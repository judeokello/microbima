import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RequisitionActivityService } from './requisition-activity.service';
import { RequisitionSetupService } from './requisition-setup.service';
import { RequisitionNotifyService } from './requisition-notify.service';
import { ValidationException } from '../../exceptions/validation.exception';
import { ErrorCodes } from '../../enums/error-codes.enum';
import { SubmissionStatus, LineDecision, Prisma } from '@prisma/client';

export interface LineDecisionInput {
  lineId: string;
  decision: LineDecision;
  declineNote?: string;
}

/**
 * Service for handling requisition approval decisions
 *
 * Implements User Story 2: Approve or decline each line
 *
 * Key responsibilities:
 * - First approver decisions (CEO or named approver) - FR-012
 * - Finance decisions (finance user or stand-in) - FR-012, FR-017
 * - Self-approval refusal - FR-014
 * - First-wins concurrency control - FR-027
 * - Decline note validation
 * - Status progression (PENDING_FIRST_APPROVAL → PENDING_FINANCE → READY_TO_PAY)
 * - Notification of authors and finance approvers (FR-022)
 */
@Injectable()
export class RequisitionApprovalService {
  private readonly logger = new Logger(RequisitionApprovalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly activityService: RequisitionActivityService,
    private readonly setupService: RequisitionSetupService,
    private readonly notifyService: RequisitionNotifyService,
  ) {}

  /**
   * Confirm first-stage decisions (CEO or named approver)
   *
   * FR-012: Line-by-line decisions
   * FR-014: Refuse self-approval
   * FR-027: First-wins concurrency
   *
   * @throws ValidationException if validation fails or already decided
   */
  async confirmFirstDecisions(
    submissionId: string,
    approverId: string,
    decisions: LineDecisionInput[],
    correlationId: string,
  ): Promise<void> {
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
      include: { lines: true },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    // FR-014: Refuse self-approval
    if (submission.authorUserId === approverId) {
      throw ValidationException.forField(
        'approval',
        'You cannot approve or decline your own submission (FR-014)',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Check approver is authorized (named / CEO / CEO-own designated)
    const effectiveFirstApprover = await this.setupService.getEffectiveFirstApprover({
      namedFirstApproverUserId: submission.namedFirstApproverUserId,
      authorUserId: submission.authorUserId,
    });

    if (!effectiveFirstApprover || effectiveFirstApprover !== approverId) {
      throw ValidationException.forField(
        'approval',
        'You are not authorized to approve this submission at the first stage',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    const validationErrors: Record<string, string> = {};

    // Validate decisions
    for (const decision of decisions) {
      const line = submission.lines.find((l) => l.id === decision.lineId);

      if (!line) {
        validationErrors[`line.${decision.lineId}`] = 'Line not found';
        continue;
      }

      // FR-027: First-wins - check if already decided
      if (line.firstDecision !== LineDecision.PENDING) {
        validationErrors[`line.${decision.lineId}`] =
          `Line already decided by ${line.firstDecisionBy} (FR-027: first decision wins)`;
        continue;
      }

      // Require decline note when declining
      if (decision.decision === LineDecision.DECLINED && !decision.declineNote?.trim()) {
        validationErrors[`line.${decision.lineId}`] =
          'Decline note is required when declining a line';
      }
    }

    if (Object.keys(validationErrors).length > 0) {
      throw ValidationException.withMultipleErrors(validationErrors);
    }

    // Apply decisions in transaction
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();

      for (const decision of decisions) {
        await tx.requisitionLine.update({
          where: { id: decision.lineId },
          data: {
            firstDecision: decision.decision,
            firstDeclineNote: decision.declineNote?.trim() || null,
            firstDecisionBy: approverId,
            firstDecisionAt: now,
          },
        });

        // Log activity
        await this.activityService.logLineDecided(
          submissionId,
          decision.lineId,
          'FIRST',
          approverId,
          decision.decision,
          decision.declineNote,
          correlationId,
          tx,
        );
      }

      // Update submission status based on outcomes
      await this.updateSubmissionStatusAfterFirstDecisions(submissionId, tx);
    });

    this.logger.log(
      `✅ First decisions confirmed for ${submission.shortNumber} by ${approverId}: ${decisions.length} lines`,
    );

    // Notify author of decisions (FR-022)
    const approvedCount = decisions.filter((d) => d.decision === LineDecision.APPROVED).length;
    const declinedCount = decisions.filter((d) => d.decision === LineDecision.DECLINED).length;
    await this.notifyService.notifyFirstDecisionsMade(
      submissionId,
      approvedCount,
      declinedCount,
      correlationId,
    );

    // If lines approved, notify finance (FR-022)
    if (approvedCount > 0) {
      const financeApprover = await this.setupService.getEffectiveFinanceApprover({
        authorUserId: submission.authorUserId,
      });
      if (financeApprover) {
        await this.notifyService.notifyFinanceDecisionNeeded(
          submissionId,
          financeApprover,
          approvedCount,
          correlationId,
        );
      }
    }
  }

  /**
   * Confirm finance-stage decisions (finance user or stand-in)
   *
   * FR-012: Line-by-line decisions
   * FR-014: Refuse self-approval
   * FR-017: Finance stand-in can decide
   * FR-027: First-wins concurrency
   *
   * @throws ValidationException if validation fails or already decided
   */
  async confirmFinanceDecisions(
    submissionId: string,
    deciderId: string,
    decisions: LineDecisionInput[],
    correlationId: string,
  ): Promise<void> {
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
      include: { lines: true },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    // FR-014: Refuse self-approval at finance stage too
    if (submission.authorUserId === deciderId) {
      throw ValidationException.forField(
        'approval',
        'You cannot approve or decline your own submission (FR-014)',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Check decider is authorized (finance, stand-in, or finance-own designated)
    const effectiveFinanceApprover = await this.setupService.getEffectiveFinanceApprover({
      authorUserId: submission.authorUserId,
    });
    const financeUserId = await this.setupService.getFinanceUserId();
    const isStandIn = await this.setupService.isFinanceStandIn(deciderId);
    const isFinanceOwnRoute =
      !!financeUserId && submission.authorUserId === financeUserId;

    if (isFinanceOwnRoute) {
      if (!effectiveFinanceApprover || effectiveFinanceApprover !== deciderId) {
        throw ValidationException.forField(
          'approval',
          'You are not authorized to approve finance\'s own submission at the second stage',
          ErrorCodes.AUTHORIZATION_ERROR,
        );
      }
    } else if (effectiveFinanceApprover !== deciderId && !isStandIn) {
      throw ValidationException.forField(
        'approval',
        'You are not authorized to approve this submission at the finance stage',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    const validationErrors: Record<string, string> = {};

    // Validate decisions
    for (const decision of decisions) {
      const line = submission.lines.find((l) => l.id === decision.lineId);

      if (!line) {
        validationErrors[`line.${decision.lineId}`] = 'Line not found';
        continue;
      }

      // Must have first approval before finance
      if (line.firstDecision !== LineDecision.APPROVED) {
        validationErrors[`line.${decision.lineId}`] =
          'Line must be approved at first stage before finance decision';
        continue;
      }

      // FR-027: First-wins - check if already decided
      if (line.financeDecision !== LineDecision.PENDING) {
        validationErrors[`line.${decision.lineId}`] =
          `Line already decided by ${line.financeDecisionBy} (FR-027: first decision wins)`;
        continue;
      }

      // Require decline note when declining
      if (decision.decision === LineDecision.DECLINED && !decision.declineNote?.trim()) {
        validationErrors[`line.${decision.lineId}`] =
          'Decline note is required when declining a line';
      }
    }

    if (Object.keys(validationErrors).length > 0) {
      throw ValidationException.withMultipleErrors(validationErrors);
    }

    // Apply decisions in transaction
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();

      for (const decision of decisions) {
        await tx.requisitionLine.update({
          where: { id: decision.lineId },
          data: {
            financeDecision: decision.decision,
            financeDeclineNote: decision.declineNote?.trim() || null,
            financeDecisionBy: deciderId,
            financeDecisionAt: now,
          },
        });

        // Log activity
        await this.activityService.logLineDecided(
          submissionId,
          decision.lineId,
          'FINANCE',
          deciderId,
          decision.decision,
          decision.declineNote,
          correlationId,
          tx,
        );
      }

      // Update submission status based on outcomes
      await this.updateSubmissionStatusAfterFinanceDecisions(submissionId, tx);
    });

    this.logger.log(
      `✅ Finance decisions confirmed for ${submission.shortNumber} by ${deciderId}: ${decisions.length} lines`,
    );

    // Notify author of decisions (FR-022)
    const approvedCount = decisions.filter((d) => d.decision === LineDecision.APPROVED).length;
    const declinedCount = decisions.filter((d) => d.decision === LineDecision.DECLINED).length;
    await this.notifyService.notifyFinanceDecisionsMade(
      submissionId,
      approvedCount,
      declinedCount,
      correlationId,
    );

    // If all approved, notify ready to pay
    if (approvedCount > 0 && declinedCount === 0) {
      const totalAmount = decisions.reduce((sum, d) => {
        const line = submission.lines.find((l) => l.id === d.lineId);
        return sum + (line?.amountKes ?? 0);
      }, 0);
      await this.notifyService.notifyReadyToPay(submissionId, totalAmount, correlationId);
    }
  }

  /**
   * Update submission status after first approver decisions
   *
   * Logic:
   * - All lines approved → PENDING_FINANCE (set firstApprovalCompletedAt)
   * - Any declined or pending → Keep PENDING_FIRST_APPROVAL
   */
  private async updateSubmissionStatusAfterFirstDecisions(
    submissionId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    // Count lines by first decision
    const pendingFirst = await tx.requisitionLine.count({
      where: {
        submissionId,
        firstDecision: LineDecision.PENDING,
      },
    });

    const approvedFirst = await tx.requisitionLine.count({
      where: {
        submissionId,
        firstDecision: LineDecision.APPROVED,
      },
    });

    // If no pending and at least one approved, move to finance stage
    if (pendingFirst === 0 && approvedFirst > 0) {
      await tx.requisitionSubmission.update({
        where: { id: submissionId },
        data: {
          status: SubmissionStatus.PENDING_FINANCE,
          firstApprovalCompletedAt: new Date(),
        },
      });

      this.logger.log(
        `📋 Submission ${submissionId} moved to PENDING_FINANCE (${approvedFirst} lines approved at first stage)`,
      );
    } else {
      this.logger.log(
        `📋 Submission ${submissionId} remains PENDING_FIRST_APPROVAL (${pendingFirst} lines still pending)`,
      );
    }
  }

  /**
   * Update submission status after finance decisions
   *
   * Logic:
   * - All lines decided AND at least one approved → READY_TO_PAY (set financeApprovalCompletedAt)
   * - Else → Keep PENDING_FINANCE or revert to PENDING_FIRST_APPROVAL if declined lines
   */
  private async updateSubmissionStatusAfterFinanceDecisions(
    submissionId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    // Count lines by finance decision
    const pendingFinance = await tx.requisitionLine.count({
      where: {
        submissionId,
        firstDecision: LineDecision.APPROVED, // Lines that reached finance
        financeDecision: LineDecision.PENDING,
      },
    });

    const approvedFinance = await tx.requisitionLine.count({
      where: {
        submissionId,
        financeDecision: LineDecision.APPROVED,
      },
    });

    const pendingFirst = await tx.requisitionLine.count({
      where: {
        submissionId,
        firstDecision: LineDecision.PENDING, // Declined lines back with author
      },
    });

    // If no pending finance decisions and at least one approved by finance → ready to pay
    if (pendingFinance === 0 && pendingFirst === 0 && approvedFinance > 0) {
      await tx.requisitionSubmission.update({
        where: { id: submissionId },
        data: {
          status: SubmissionStatus.READY_TO_PAY,
          financeApprovalCompletedAt: new Date(),
        },
      });

      this.logger.log(
        `💰 Submission ${submissionId} READY_TO_PAY (${approvedFinance} lines approved by finance)`,
      );
    } else if (pendingFirst > 0) {
      // Some lines declined by finance, back with author
      await tx.requisitionSubmission.update({
        where: { id: submissionId },
        data: {
          status: SubmissionStatus.PENDING_FIRST_APPROVAL, // Mixed outcome, back to author
        },
      });

      this.logger.log(
        `📋 Submission ${submissionId} back to PENDING_FIRST_APPROVAL (${pendingFirst} lines declined by finance)`,
      );
    } else {
      this.logger.log(
        `📋 Submission ${submissionId} remains PENDING_FINANCE (${pendingFinance} lines still pending)`,
      );
    }
  }
}
