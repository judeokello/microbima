import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RequisitionActivityService } from './requisition-activity.service';
import { RequisitionNumberService } from './requisition-number.service';
import { RequisitionSetupService } from './requisition-setup.service';
import { ValidationException } from '../../exceptions/validation.exception';
import { ErrorCodes } from '../../enums/error-codes.enum';
import { validateRequisitionAmount } from './requisition-amount.util';
import {
  SubmissionType,
  SubmissionStatus,
  LineDecision,
  RequisitionSubmission,
  RequisitionLine,
  Prisma,
} from '@prisma/client';

/**
 * Service for managing requisition submissions, drafts, and submissions.
 *
 * Implements User Story 1: Draft CRUD, submit, withdraw
 *
 * Key responsibilities:
 * - Create/edit/delete drafts (author-only, FR-001)
 * - Submit drafts (allocate short number, snapshot scheme status, FR-010, FR-004)
 * - Withdraw before first decision (FR-011)
 * - Validation: amounts, file count, reimbursement files, line limits (FR-003, FR-006)
 * - Activity logging via RequisitionActivityService
 */
@Injectable()
export class RequisitionService {
  private readonly logger = new Logger(RequisitionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly activityService: RequisitionActivityService,
    private readonly numberService: RequisitionNumberService,
    private readonly setupService: RequisitionSetupService,
  ) {}

  /**
   * Create a draft requisition or reimbursement.
   *
   * FR-001: Requires requisition role
   * FR-002: Type is immutable after create
   * FR-003: 1-20 lines, whole KES > 0
   *
   * @throws ValidationException if validation fails
   */
  async createDraft(
    data: {
      type: SubmissionType;
      neededByDate?: Date;
      lines: Array<{
        amountKes: number;
        purposeId: string;
        description: string;
        schemeId: number;
      }>;
    },
    userId: string,
    correlationId: string,
    hasRequisitionRole = true,
  ): Promise<RequisitionSubmission & { lines: RequisitionLine[] }> {
    const validationErrors: Record<string, string> = {};

    // FR-001: Must have requisition role
    if (!hasRequisitionRole) {
      throw ValidationException.forField(
        'role',
        'Creating a requisition requires the requisition role',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // FR-003: Validate line count
    if (data.lines.length === 0) {
      validationErrors['lines'] = 'At least one line is required';
    }
    if (data.lines.length > 20) {
      validationErrors['lines'] = 'Maximum 20 lines allowed per submission (FR-003)';
    }

    // FR-003: Validate each line amount
    data.lines.forEach((line, index) => {
      try {
        validateRequisitionAmount(line.amountKes, `lines[${index}].amountKes`);
      } catch (error) {
        if (error instanceof ValidationException) {
          validationErrors[`lines[${index}].amountKes`] = error.message.split(': ')[1] || error.message;
        }
      }

      if (!line.description?.trim()) {
        validationErrors[`lines[${index}].description`] = 'Description is required';
      }
    });

    if (Object.keys(validationErrors).length > 0) {
      throw ValidationException.withMultipleErrors(validationErrors);
    }

    // Create draft in transaction
    const result = await this.prisma.$transaction(async (tx) => {
      const submission = await tx.requisitionSubmission.create({
        data: {
          type: data.type,
          status: SubmissionStatus.DRAFT,
          authorUserId: userId,
          neededByDate: data.neededByDate,
          lines: {
            create: data.lines.map((line, index) => ({
              amountKes: line.amountKes,
              purposeId: line.purposeId,
              description: line.description.trim(),
              schemeId: line.schemeId,
              sortOrder: index,
              firstDecision: LineDecision.PENDING,
              financeDecision: LineDecision.PENDING,
            })),
          },
        },
        include: {
          lines: true,
        },
      });

      // Log activity within transaction
      await this.activityService.logDraftCreated(submission.id, userId, correlationId, tx);

      return submission;
    });

    this.logger.log(
      `✅ Created draft ${result.id} (type=${result.type}, lines=${result.lines.length})`,
    );

    return result;
  }

  /**
   * Edit a draft submission.
   *
   * - Only drafts can be edited
   * - Only author can edit
   * - Lines can be added/updated/removed
   *
   * @throws ValidationException if not editable or validation fails
   */
  async editDraft(
    submissionId: string,
    data: {
      neededByDate?: Date;
      lines?: Array<{
        id?: string;
        amountKes: number;
        purposeId: string;
        description: string;
        schemeId: number;
      }>;
    },
    userId: string,
    correlationId: string,
  ): Promise<RequisitionSubmission & { lines: RequisitionLine[] }> {
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
      include: { lines: true },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    // Only author can edit
    if (submission.authorUserId !== userId) {
      throw ValidationException.forField(
        'submission',
        'You can only edit your own submissions',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Only drafts can be edited
    if (submission.status !== SubmissionStatus.DRAFT) {
      throw ValidationException.forField(
        'status',
        'Only drafts can be edited. Use resubmit for declined lines.',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    // Validate lines if provided
    const validationErrors: Record<string, string> = {};

    if (data.lines) {
      if (data.lines.length === 0) {
        validationErrors['lines'] = 'At least one line is required';
      }
      if (data.lines.length > 20) {
        validationErrors['lines'] = 'Maximum 20 lines allowed per submission (FR-003)';
      }

      data.lines.forEach((line, index) => {
        try {
          validateRequisitionAmount(line.amountKes, `lines[${index}].amountKes`);
        } catch (error) {
          if (error instanceof ValidationException) {
            validationErrors[`lines[${index}].amountKes`] = error.message.split(': ')[1] || error.message;
          }
        }

        if (!line.description?.trim()) {
          validationErrors[`lines[${index}].description`] = 'Description is required';
        }
      });
    }

    if (Object.keys(validationErrors).length > 0) {
      throw ValidationException.withMultipleErrors(validationErrors);
    }

    // Update in transaction
    const result = await this.prisma.$transaction(async (tx) => {
      // Delete existing lines if replacing
      if (data.lines) {
        await tx.requisitionLine.deleteMany({
          where: { submissionId },
        });
      }

      // Update submission
      const updated = await tx.requisitionSubmission.update({
        where: { id: submissionId },
        data: {
          neededByDate: data.neededByDate,
          lines: data.lines
            ? {
                create: data.lines.map((line, index) => ({
                  amountKes: line.amountKes,
                  purposeId: line.purposeId,
                  description: line.description.trim(),
                  schemeId: line.schemeId,
                  sortOrder: index,
                  firstDecision: LineDecision.PENDING,
                  financeDecision: LineDecision.PENDING,
                })),
              }
            : undefined,
        },
        include: {
          lines: true,
        },
      });

      // Log activity within transaction
      await this.activityService.logDraftUpdated(submissionId, userId, correlationId, tx);

      return updated;
    });

    this.logger.log(`✅ Updated draft ${submissionId}`);

    return result;
  }

  /**
   * Delete a draft submission.
   *
   * - Only drafts can be deleted
   * - Only author can delete
   *
   * @throws ValidationException if not deletable
   */
  async deleteDraft(
    submissionId: string,
    userId: string,
    correlationId: string,
  ): Promise<void> {
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    // Only author can delete
    if (submission.authorUserId !== userId) {
      throw ValidationException.forField(
        'submission',
        'You can only delete your own submissions',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Only drafts can be deleted
    if (submission.status !== SubmissionStatus.DRAFT) {
      throw ValidationException.forField(
        'status',
        'Only drafts can be deleted',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      // Delete submission (cascade deletes lines and files via Prisma)
      await tx.requisitionSubmission.delete({
        where: { id: submissionId },
      });

      // Log activity within transaction
      await this.activityService.logDraftDeleted(submissionId, userId, correlationId, tx);
    });

    this.logger.log(`🗑️  Deleted draft ${submissionId}`);
  }

  /**
   * Submit a draft.
   *
   * FR-010: Allocate short number on first submit
   * FR-004: Snapshot inactive scheme status
   * FR-006: Reimbursement requires ≥1 file; ≤10 files
   * US5: CEO unavailable + named approver validation; CEO-own/finance-own routing
   *
   * @param submissionId - Draft submission ID
   * @param userId - Submitting user
   * @param correlationId - Request correlation ID
   * @param namedFirstApproverUserId - Optional named approver when CEO unavailable
   * @param userRoles - User's roles to determine routing
   *
   * @throws ValidationException if validation fails
   */
  async submit(
    submissionId: string,
    userId: string,
    correlationId: string,
    namedFirstApproverUserId?: string,
    userRoles?: string[],
  ): Promise<RequisitionSubmission & { lines: RequisitionLine[] }> {
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
      include: { lines: true },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    // Only author can submit
    if (submission.authorUserId !== userId) {
      throw ValidationException.forField(
        'submission',
        'You can only submit your own submissions',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Only drafts can be submitted
    if (submission.status !== SubmissionStatus.DRAFT) {
      throw ValidationException.forField(
        'status',
        'Only drafts can be submitted',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    // Validate lines exist
    if (submission.lines.length === 0) {
      throw ValidationException.forField('lines', 'Cannot submit without lines');
    }

    const validationErrors: Record<string, string> = {};

    // FR-006: Check file count
    const fileCount = await this.prisma.requisitionFile.count({
      where: { submissionId },
    });

    if (fileCount > 10) {
      validationErrors['files'] = 'Maximum 10 files allowed per submission (FR-006)';
    }

    // FR-006: Reimbursement must have files
    if (submission.type === SubmissionType.REIMBURSEMENT && fileCount === 0) {
      validationErrors['files'] =
        'Reimbursement requires at least one proof-of-spend file (FR-006)';
    }

    // US5: Validate CEO unavailable + named approver requirements
    const setup = await this.setupService.getSetup();
    const isCeoUnavailable = await this.setupService.isCeoUnavailable();
    const isCeo = userRoles?.includes('ceo') ?? false;
    const isFinance = userRoles?.includes('finance') ?? false;

    // US5: CEO's own submission never uses named approver picker
    if (isCeo) {
      // CEO submission always goes to ceoOwnFirstApproverUserId
      if (namedFirstApproverUserId) {
        validationErrors['namedFirstApproverUserId'] =
          'CEO submissions do not use named approver picker';
      }
    } else if (isCeoUnavailable && !isFinance) {
      // US5: Staff submissions during CEO unavailable must name an approver
      if (!namedFirstApproverUserId) {
        validationErrors['namedFirstApproverUserId'] =
          'Named approver is required when CEO is unavailable';
      } else {
        // Validate named approver is not the author
        if (namedFirstApproverUserId === userId) {
          validationErrors['namedFirstApproverUserId'] =
            'You cannot name yourself as approver';
        }

        // Validate named approver is not finance user
        const financeUserId = await this.setupService.getFinanceUserId();
        if (financeUserId && namedFirstApproverUserId === financeUserId) {
          validationErrors['namedFirstApproverUserId'] =
            'You cannot name the finance user as approver';
        }

        // For finance's own submission, validate named approver is not their second approver
        if (isFinance && setup.financeOwnSecondApproverUserId) {
          if (namedFirstApproverUserId === setup.financeOwnSecondApproverUserId) {
            validationErrors['namedFirstApproverUserId'] =
              'You cannot name your second approver as first approver';
          }
        }
      }
    } else if (!isCeoUnavailable && namedFirstApproverUserId && !isFinance) {
      // Named approver provided but CEO is available (not needed unless finance)
      validationErrors['namedFirstApproverUserId'] =
        'Named approver is only used when CEO is unavailable';
    }

    if (Object.keys(validationErrors).length > 0) {
      throw ValidationException.withMultipleErrors(validationErrors);
    }

    // Submit in transaction
    const result = await this.prisma.$transaction(async (tx) => {
      // FR-010: Allocate short number if first submit
      let shortNumber = submission.shortNumber;
      if (!shortNumber) {
        shortNumber = await this.numberService.allocateShortNumber();
      }

      // FR-004: Snapshot scheme inactive status for each line
      let hasInactiveScheme = false;

      for (const line of submission.lines) {
        const scheme = await tx.scheme.findUnique({
          where: { id: line.schemeId },
        });

        if (scheme) {
          const isInactive = !scheme.isActive;
          if (isInactive) {
            hasInactiveScheme = true;
          }

          await tx.requisitionLine.update({
            where: { id: line.id },
            data: {
              schemeNameAtSubmit: scheme.schemeName,
              schemeInactiveAtSubmit: isInactive,
            },
          });
        }
      }

      // Update submission status
      const updated = await tx.requisitionSubmission.update({
        where: { id: submissionId },
        data: {
          status: SubmissionStatus.PENDING_FIRST_APPROVAL,
          shortNumber,
          submittedAt: new Date(),
          namedFirstApproverUserId,
          schemeInactiveAny: hasInactiveScheme,
        },
        include: {
          lines: true,
        },
      });

      // Log activity within transaction
      await this.activityService.logSubmitted(submissionId, userId, correlationId, tx);

      return updated;
    });

    this.logger.log(
      `📤 Submitted ${result.shortNumber} (id=${submissionId}, type=${result.type})`,
    );

    // Note: Notification enqueue will be handled by controller after successful submit
    // Mail failure must NOT roll back domain transaction (FR-022)

    return result;
  }

  /**
   * Withdraw a submission before any first decision.
   *
   * FR-011: Withdraw only before any line has first decision
   *
   * @throws ValidationException if withdraw not allowed
   */
  async withdraw(
    submissionId: string,
    userId: string,
    correlationId: string,
  ): Promise<RequisitionSubmission> {
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    // Only author can withdraw
    if (submission.authorUserId !== userId) {
      throw ValidationException.forField(
        'submission',
        'You can only withdraw your own submissions',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Can only withdraw submitted items (not drafts or paid)
    if (submission.status === SubmissionStatus.DRAFT) {
      throw ValidationException.forField('status', 'Cannot withdraw a draft (already editable)');
    }

    if (submission.status === SubmissionStatus.PAID) {
      throw ValidationException.forField('status', 'Cannot withdraw a paid submission');
    }

    // FR-011: Check no first decisions exist
    const linesWithDecisions = await this.prisma.requisitionLine.findMany({
      where: {
        submissionId,
        firstDecision: {
          not: LineDecision.PENDING,
        },
      },
    });

    if (linesWithDecisions.length > 0) {
      throw ValidationException.forField(
        'status',
        'Cannot withdraw after any line has been decided (FR-011)',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    // Withdraw in transaction
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.requisitionSubmission.update({
        where: { id: submissionId },
        data: {
          status: SubmissionStatus.DRAFT,
          submittedAt: null,
        },
      });

      // Log activity within transaction
      await this.activityService.logWithdrawn(submissionId, userId, correlationId, tx);

      return updated;
    });

    this.logger.log(`⏪ Withdrew ${submission.shortNumber} (id=${submissionId})`);

    return result;
  }

  /**
   * Resubmit declined lines (FR-013)
   *
   * - Author can edit declined lines
   * - Editing approved line clears that line's decisions
   * - Lines not changed keep their decisions
   *
   * @throws ValidationException if not allowed
   */
  async resubmitDeclinedLines(
    submissionId: string,
    data: {
      lines: Array<{
        id: string;
        amountKes: number;
        purposeId: string;
        description: string;
        schemeId: number;
      }>;
    },
    userId: string,
    correlationId: string,
  ): Promise<RequisitionSubmission & { lines: RequisitionLine[] }> {
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
      include: { lines: true },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    // Only author can resubmit
    if (submission.authorUserId !== userId) {
      throw ValidationException.forField(
        'submission',
        'You can only resubmit your own submissions',
        ErrorCodes.AUTHORIZATION_ERROR,
      );
    }

    // Cannot resubmit after paid
    if (submission.status === SubmissionStatus.PAID) {
      throw ValidationException.forField(
        'status',
        'Cannot resubmit lines after submission is paid (closed)',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    const validationErrors: Record<string, string> = {};

    // Validate each line
    data.lines.forEach((lineInput, index) => {
      try {
        validateRequisitionAmount(lineInput.amountKes, `lines[${index}].amountKes`);
      } catch (error) {
        if (error instanceof ValidationException) {
          validationErrors[`lines[${index}].amountKes`] = error.message.split(': ')[1] || error.message;
        }
      }

      if (!lineInput.description?.trim()) {
        validationErrors[`lines[${index}].description`] = 'Description is required';
      }
    });

    if (Object.keys(validationErrors).length > 0) {
      throw ValidationException.withMultipleErrors(validationErrors);
    }

    // Update lines in transaction
    const result = await this.prisma.$transaction(async (tx) => {
      for (const lineInput of data.lines) {
        const existingLine = submission.lines.find((l) => l.id === lineInput.id);

        if (!existingLine) {
          throw ValidationException.forField('line', `Line ${lineInput.id} not found`);
        }

        // Check if line has changed
        const hasChanged =
          existingLine.amountKes !== lineInput.amountKes ||
          existingLine.purposeId !== lineInput.purposeId ||
          existingLine.description.trim() !== lineInput.description.trim() ||
          existingLine.schemeId !== lineInput.schemeId;

        if (hasChanged) {
          // FR-013: Clear decisions if line changed
          await tx.requisitionLine.update({
            where: { id: lineInput.id },
            data: {
              amountKes: lineInput.amountKes,
              purposeId: lineInput.purposeId,
              description: lineInput.description.trim(),
              schemeId: lineInput.schemeId,
              // Clear first approval decisions
              firstDecision: LineDecision.PENDING,
              firstDeclineNote: null,
              firstDecisionBy: null,
              firstDecisionAt: null,
              // Clear finance decisions if any
              financeDecision: LineDecision.PENDING,
              financeDeclineNote: null,
              financeDecisionBy: null,
              financeDecisionAt: null,
            },
          });

          // Log resubmit activity
          await this.activityService.logLineResubmitted(
            submissionId,
            lineInput.id,
            userId,
            correlationId,
            tx,
          );

          this.logger.log(
            `📝 Line ${lineInput.id} resubmitted (decisions cleared, returns to first approver)`,
          );
        }
      }

      // Reload submission with updated lines
      const updated = await tx.requisitionSubmission.findUnique({
        where: { id: submissionId },
        include: { lines: true },
      });

      return updated!;
    });

    this.logger.log(`✅ Resubmitted lines for ${submission.shortNumber}`);

    return result;
  }
}
