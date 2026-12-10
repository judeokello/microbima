import { Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { PrismaService } from '../../prisma/prisma.service';
import { MessagingService } from '../messaging/messaging.service';
import { RequisitionActionTokenService } from './requisition-action-token.service';
import { RequisitionActivityService } from './requisition-activity.service';
/**
 * Service for requisition notifications.
 *
 * User Story 2: Notify author on decide + finance actors when lines reach finance
 *
 * Key responsibilities:
 * - Send submission confirmation emails
 * - Notify approvers when decisions are needed
 * - Notify author when decisions are made
 * - Notify finance when lines are approved by first approver
 * - Never roll back domain transactions on mail failures (catch and log only)
 */
@Injectable()
export class RequisitionNotifyService {
  private readonly logger = new Logger(RequisitionNotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly messagingService: MessagingService,
    private readonly actionTokenService: RequisitionActionTokenService,
    private readonly activityService: RequisitionActivityService,
  ) {}

  private async recordSendFailure(
    submissionId: string | null,
    correlationId: string,
    operation: string,
    error: unknown,
    templateKey?: string,
  ): Promise<void> {
    const reason = error instanceof Error ? error.message : String(error);
    await this.activityService.logNotificationFailed(
      submissionId,
      'system',
      correlationId,
      'EMAIL',
      `${operation}: ${reason}`,
      templateKey,
    );
  }

  /**
   * Notify author that submission was submitted successfully.
   * Called after submit action completes.
   *
   * @param submissionId Submission ID
   * @param correlationId Request correlation ID
   */
  async notifySubmitted(submissionId: string, correlationId: string): Promise<void> {
    try {
      const submission = await this.prisma.requisitionSubmission.findUnique({
        where: { id: submissionId },
        include: {
          lines: true,
        },
      });

      if (!submission) {
        this.logger.warn(`[${correlationId}] Submission not found: ${submissionId}`);
        return;
      }

      // Get author user details
      const author = await this.getUser(submission.authorUserId);
      if (!author?.customer_id) {
        this.logger.warn(
          `[${correlationId}] Author has no customer_id: ${submission.authorUserId}`,
        );
        return;
      }

      const totalAmount = submission.lines.reduce((sum, line) => sum + line.amountKes, 0);

      await this.messagingService.enqueue({
        templateKey: 'requisition_submitted',
        customerId: author.customer_id,
        placeholderValues: {
          short_number: submission.shortNumber ?? 'Draft',
          type: submission.type,
          total_amount: totalAmount,
          line_count: submission.lines.length,
          submitted_at: submission.submittedAt ?? new Date(),
        },
        correlationId,
      });

      this.logger.log(
        `[${correlationId}] Enqueued submission notification for ${submissionId}`,
      );
    } catch (error) {
      // Never roll back domain transaction on mail failure
      this.logger.error(
        `[${correlationId}] Failed to send submission notification: ${error}`,
        error instanceof Error ? error.stack : undefined,
      );
      Sentry.captureException(error, {
        tags: {
          service: 'RequisitionNotifyService',
          operation: 'notifySubmitted',
        },
        extra: {
          submissionId,
          correlationId,
        },
      });
      await this.recordSendFailure(
        submissionId,
        correlationId,
        'notifySubmitted',
        error,
        'requisition_submitted',
      );
    }
  }

  /**
   * Notify first approver that decisions are needed.
   * Called after submission is submitted.
   *
   * US6: Creates action tokens for approve/decline links
   *
   * @param submissionId Submission ID
   * @param approverUserId First approver user ID
   * @param correlationId Request correlation ID
   */
  async notifyFirstApproverDecisionNeeded(
    submissionId: string,
    approverUserId: string,
    correlationId: string,
  ): Promise<void> {
    try {
      const submission = await this.prisma.requisitionSubmission.findUnique({
        where: { id: submissionId },
        include: {
          lines: true,
          files: true,
        },
      });

      if (!submission) {
        this.logger.warn(`[${correlationId}] Submission not found: ${submissionId}`);
        return;
      }

      const approver = await this.getUser(approverUserId);
      if (!approver?.customer_id) {
        this.logger.warn(`[${correlationId}] Approver has no customer_id: ${approverUserId}`);
        return;
      }

      // US6: Create action tokens for approve/decline
      const { approveToken, declineToken } =
        await this.actionTokenService.createTokensForSubmission(submissionId, approverUserId);

      const totalAmount = submission.lines.reduce((sum, line) => sum + line.amountKes, 0);

      // US6: Describe files but never attach them
      const fileDescriptions = submission.files.map((f) => f.originalFileName).join(', ');

      await this.messagingService.enqueue({
        templateKey: 'requisition_first_approval_needed',
        customerId: approver.customer_id,
        placeholderValues: {
          short_number: submission.shortNumber ?? 'Draft',
          type: submission.type,
          total_amount: totalAmount,
          line_count: submission.lines.length,
          submitted_at: submission.submittedAt ?? new Date(),
          approve_link: `${process.env.FRONTEND_URL}/requisitions/action/${approveToken}`,
          decline_link: `${process.env.FRONTEND_URL}/requisitions/action/${declineToken}`,
          file_descriptions: fileDescriptions || 'No files attached',
          file_count: submission.files.length,
        },
        correlationId,
      });

      this.logger.log(
        `[${correlationId}] Enqueued first approval notification with action tokens for ${submissionId}`,
      );
    } catch (error) {
      this.logger.error(
        `[${correlationId}] Failed to send first approval notification: ${error}`,
        error instanceof Error ? error.stack : undefined,
      );
      Sentry.captureException(error, {
        tags: {
          service: 'RequisitionNotifyService',
          operation: 'notifyFirstApproverDecisionNeeded',
        },
        extra: {
          submissionId,
          approverUserId,
          correlationId,
        },
      });
      await this.recordSendFailure(
        submissionId,
        correlationId,
        'notifyFirstApproverDecisionNeeded',
        error,
      );
    }
  }

  /**
   * Notify author that first decisions have been made.
   * Called after first approver makes decisions.
   *
   * @param submissionId Submission ID
   * @param approvedCount Number of lines approved
   * @param declinedCount Number of lines declined
   * @param correlationId Request correlation ID
   */
  async notifyFirstDecisionsMade(
    submissionId: string,
    approvedCount: number,
    declinedCount: number,
    correlationId: string,
  ): Promise<void> {
    try {
      const submission = await this.prisma.requisitionSubmission.findUnique({
        where: { id: submissionId },
      });

      if (!submission) {
        this.logger.warn(`[${correlationId}] Submission not found: ${submissionId}`);
        return;
      }

      const author = await this.getUser(submission.authorUserId);
      if (!author?.customer_id) {
        this.logger.warn(
          `[${correlationId}] Author has no customer_id: ${submission.authorUserId}`,
        );
        return;
      }

      await this.messagingService.enqueue({
        templateKey: 'requisition_first_decisions_made',
        customerId: author.customer_id,
        placeholderValues: {
          short_number: submission.shortNumber ?? 'Draft',
          approved_count: approvedCount,
          declined_count: declinedCount,
        },
        correlationId,
      });

      this.logger.log(
        `[${correlationId}] Enqueued first decisions notification for ${submissionId}`,
      );
    } catch (error) {
      this.logger.error(
        `[${correlationId}] Failed to send first decisions notification: ${error}`,
        error instanceof Error ? error.stack : undefined,
      );
      Sentry.captureException(error, {
        tags: {
          service: 'RequisitionNotifyService',
          operation: 'notifyFirstDecisionsMade',
        },
        extra: {
          submissionId,
          approvedCount,
          declinedCount,
          correlationId,
        },
      });
      await this.recordSendFailure(
        submissionId,
        correlationId,
        'notifyFirstDecisionsMade',
        error,
      );
    }
  }

  /**
   * Notify finance approver that lines are ready for finance decision.
   * Called after first approver approves one or more lines.
   *
   * US6: Creates action tokens for approve/decline links
   *
   * @param submissionId Submission ID
   * @param financeApproverUserId Finance approver user ID
   * @param lineCount Number of lines waiting for finance
   * @param correlationId Request correlation ID
   */
  async notifyFinanceDecisionNeeded(
    submissionId: string,
    financeApproverUserId: string,
    lineCount: number,
    correlationId: string,
  ): Promise<void> {
    try {
      const submission = await this.prisma.requisitionSubmission.findUnique({
        where: { id: submissionId },
        include: {
          lines: true,
          files: true,
        },
      });

      if (!submission) {
        this.logger.warn(`[${correlationId}] Submission not found: ${submissionId}`);
        return;
      }

      const financeApprover = await this.getUser(financeApproverUserId);
      if (!financeApprover?.customer_id) {
        this.logger.warn(
          `[${correlationId}] Finance approver has no customer_id: ${financeApproverUserId}`,
        );
        return;
      }

      // US6: Create action tokens for approve/decline
      const { approveToken, declineToken } =
        await this.actionTokenService.createTokensForSubmission(submissionId, financeApproverUserId);

      // US6: Describe files but never attach them
      const fileDescriptions = submission.files.map((f) => f.originalFileName).join(', ');

      await this.messagingService.enqueue({
        templateKey: 'requisition_finance_approval_needed',
        customerId: financeApprover.customer_id,
        placeholderValues: {
          short_number: submission.shortNumber ?? 'Draft',
          line_count: lineCount,
          approve_link: `${process.env.FRONTEND_URL}/requisitions/action/${approveToken}`,
          decline_link: `${process.env.FRONTEND_URL}/requisitions/action/${declineToken}`,
          file_descriptions: fileDescriptions || 'No files attached',
          file_count: submission.files.length,
        },
        correlationId,
      });

      this.logger.log(
        `[${correlationId}] Enqueued finance approval notification with action tokens for ${submissionId}`,
      );
    } catch (error) {
      this.logger.error(
        `[${correlationId}] Failed to send finance approval notification: ${error}`,
        error instanceof Error ? error.stack : undefined,
      );
      Sentry.captureException(error, {
        tags: {
          service: 'RequisitionNotifyService',
          operation: 'notifyFinanceDecisionNeeded',
        },
        extra: {
          submissionId,
          financeApproverUserId,
          lineCount,
          correlationId,
        },
      });
      await this.recordSendFailure(
        submissionId,
        correlationId,
        'notifyFinanceDecisionNeeded',
        error,
      );
    }
  }

  /**
   * Notify author that finance decisions have been made.
   * Called after finance approver makes decisions.
   *
   * @param submissionId Submission ID
   * @param approvedCount Number of lines approved
   * @param declinedCount Number of lines declined
   * @param correlationId Request correlation ID
   */
  async notifyFinanceDecisionsMade(
    submissionId: string,
    approvedCount: number,
    declinedCount: number,
    correlationId: string,
  ): Promise<void> {
    try {
      const submission = await this.prisma.requisitionSubmission.findUnique({
        where: { id: submissionId },
      });

      if (!submission) {
        this.logger.warn(`[${correlationId}] Submission not found: ${submissionId}`);
        return;
      }

      const author = await this.getUser(submission.authorUserId);
      if (!author?.customer_id) {
        this.logger.warn(
          `[${correlationId}] Author has no customer_id: ${submission.authorUserId}`,
        );
        return;
      }

      await this.messagingService.enqueue({
        templateKey: 'requisition_finance_decisions_made',
        customerId: author.customer_id,
        placeholderValues: {
          short_number: submission.shortNumber ?? 'Draft',
          approved_count: approvedCount,
          declined_count: declinedCount,
        },
        correlationId,
      });

      this.logger.log(
        `[${correlationId}] Enqueued finance decisions notification for ${submissionId}`,
      );
    } catch (error) {
      this.logger.error(
        `[${correlationId}] Failed to send finance decisions notification: ${error}`,
        error instanceof Error ? error.stack : undefined,
      );
      Sentry.captureException(error, {
        tags: {
          service: 'RequisitionNotifyService',
          operation: 'notifyFinanceDecisionsMade',
        },
        extra: {
          submissionId,
          approvedCount,
          declinedCount,
          correlationId,
        },
      });
      await this.recordSendFailure(
        submissionId,
        correlationId,
        'notifyFinanceDecisionsMade',
        error,
      );
    }
  }

  /**
   * Notify author that submission is ready to pay.
   * Called after all finance decisions are approved.
   *
   * @param submissionId Submission ID
   * @param totalAmount Total amount ready to pay
   * @param correlationId Request correlation ID
   */
  async notifyReadyToPay(
    submissionId: string,
    totalAmount: number,
    correlationId: string,
  ): Promise<void> {
    try {
      const submission = await this.prisma.requisitionSubmission.findUnique({
        where: { id: submissionId },
      });

      if (!submission) {
        this.logger.warn(`[${correlationId}] Submission not found: ${submissionId}`);
        return;
      }

      const author = await this.getUser(submission.authorUserId);
      if (!author?.customer_id) {
        this.logger.warn(
          `[${correlationId}] Author has no customer_id: ${submission.authorUserId}`,
        );
        return;
      }

      await this.messagingService.enqueue({
        templateKey: 'requisition_ready_to_pay',
        customerId: author.customer_id,
        placeholderValues: {
          short_number: submission.shortNumber ?? 'Draft',
          total_amount: totalAmount,
        },
        correlationId,
      });

      this.logger.log(`[${correlationId}] Enqueued ready to pay notification for ${submissionId}`);
    } catch (error) {
      this.logger.error(
        `[${correlationId}] Failed to send ready to pay notification: ${error}`,
        error instanceof Error ? error.stack : undefined,
      );
      Sentry.captureException(error, {
        tags: {
          service: 'RequisitionNotifyService',
          operation: 'notifyReadyToPay',
        },
        extra: {
          submissionId,
          totalAmount,
          correlationId,
        },
      });
      await this.recordSendFailure(
        submissionId,
        correlationId,
        'notifyReadyToPay',
        error,
      );
    }
  }

  /**
   * Helper to get user details from Supabase auth.users table.
   * Returns user record with customer_id if available.
   *
   * @param userId User ID
   */
  private async getUser(
    userId: string,
  ): Promise<{ id: string; customer_id?: string } | null> {
    try {
      const user = await this.prisma.$queryRaw<
        Array<{ id: string; raw_user_meta_data: any }>
      >`
        SELECT id, raw_user_meta_data
        FROM auth.users
        WHERE id = ${userId}::uuid
        LIMIT 1
      `;

      if (!user || user.length === 0) {
        return null;
      }

      return {
        id: user[0].id,
        customer_id: user[0].raw_user_meta_data?.customer_id,
      };
    } catch (error) {
      this.logger.error(`Failed to get user ${userId}:`, error);
      return null;
    }
  }
}
