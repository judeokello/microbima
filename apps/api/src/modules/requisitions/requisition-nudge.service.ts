import { Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { PrismaService } from '../../prisma/prisma.service';
import { MessagingService } from '../messaging/messaging.service';
import { RequisitionSetupService } from './requisition-setup.service';
import { RequisitionActivityService } from './requisition-activity.service';
import { ValidationException } from '../../exceptions/validation.exception';
import { ErrorCodes } from '../../enums/error-codes.enum';
import { SubmissionStatus } from '@prisma/client';

/**
 * Service for sending nudges to stuck first approvals
 *
 * US8: Finance can nudge first approver with note + email (+ SMS if enabled)
 *
 * Key responsibilities:
 * - Send nudge to first approver when submission is waiting
 * - Email + note always sent
 * - SMS only if smsNudgeEnabled is true (default false due to cost)
 * - Refuse nudge when not in PENDING_FIRST_APPROVAL status
 * - Log email/SMS failures without rolling back
 */
@Injectable()
export class RequisitionNudgeService {
  private readonly logger = new Logger(RequisitionNudgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly messagingService: MessagingService,
    private readonly setupService: RequisitionSetupService,
    private readonly activityService: RequisitionActivityService,
  ) {}

  /**
   * Send a nudge to the first approver
   *
   * US8: Finance nudge with note + email; SMS only if setting on (default off)
   *
   * @param submissionId - Requisition submission ID
   * @param financeUserId - Finance user ID sending the nudge
   * @param note - Nudge note text
   * @param correlationId - Request correlation ID
   *
   * @throws ValidationException if submission not eligible for nudge
   */
  async sendNudge(
    submissionId: string,
    financeUserId: string,
    note: string,
    correlationId: string,
  ): Promise<void> {
    // Validate note
    if (!note?.trim()) {
      throw ValidationException.forField('note', 'Nudge note is required', ErrorCodes.VALIDATION_ERROR);
    }

    // Get submission
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
      include: {
        lines: true,
      },
    });

    if (!submission) {
      throw ValidationException.forField(
        'submission',
        'Submission not found',
        ErrorCodes.NOT_FOUND,
      );
    }

    // US8: Refuse when not waiting for first approval
    if (submission.status !== SubmissionStatus.PENDING_FIRST_APPROVAL) {
      throw ValidationException.forField(
        'submission',
        'Can only nudge submissions waiting for first approval',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    // Get target approver
    const targetUserId = await this.setupService.getEffectiveFirstApprover({
      namedFirstApproverUserId: submission.namedFirstApproverUserId,
      authorUserId: submission.authorUserId,
    });
    if (!targetUserId) {
      throw ValidationException.forField(
        'approver',
        'No first approver is configured for this submission',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    // Check SMS setting (default false)
    const smsEnabled = await this.setupService.isSmsNudgeEnabled();

    // Send email
    let emailSent = false;
    let emailFailure: string | null = null;

    try {
      const targetUser = await this.getUser(targetUserId);
      if (targetUser?.customer_id) {
        await this.messagingService.enqueue({
          templateKey: 'requisition_nudge',
          customerId: targetUser.customer_id,
          placeholderValues: {
            short_number: submission.shortNumber ?? 'Draft',
            note: note.trim(),
            days_waiting: this.getDaysWaiting(submission.submittedAt),
          },
          correlationId,
        });
        emailSent = true;
      } else {
        emailFailure = 'Target user has no customer_id';
        this.logger.warn(`[${correlationId}] ${emailFailure}: ${targetUserId}`);
      }
    } catch (error) {
      // US8: Email failure must not roll back
      emailFailure = error instanceof Error ? error.message : 'Unknown error';
      this.logger.error(`[${correlationId}] Failed to send nudge email: ${error}`);
      Sentry.captureException(error, {
        tags: {
          service: 'RequisitionNudgeService',
          operation: 'sendNudge',
        },
        extra: {
          submissionId,
          targetUserId,
          correlationId,
        },
      });
    }

    // Send SMS if enabled (SMS routing handled by messaging service)
    let smsSent = false;
    let smsFailure: string | null = null;

    if (smsEnabled) {
      try {
        const targetUser = await this.getUser(targetUserId);
        if (targetUser?.customer_id) {
          // SMS is sent via the same messaging route if enabled
          // The messagingRoute determines if SMS is sent based on smsEnabled flag
          await this.messagingService.enqueue({
            templateKey: 'requisition_nudge_sms',
            customerId: targetUser.customer_id,
            placeholderValues: {
              short_number: submission.shortNumber ?? 'Draft',
              note: note.trim(),
            },
            correlationId,
          });
          smsSent = true;
        } else {
          smsFailure = 'Target user has no customer_id for SMS';
          this.logger.warn(`[${correlationId}] ${smsFailure}: ${targetUserId}`);
        }
      } catch (error) {
        // US8: SMS failure must not roll back
        smsFailure = error instanceof Error ? error.message : 'Unknown error';
        this.logger.error(`[${correlationId}] Failed to send nudge SMS: ${error}`);
        Sentry.captureException(error, {
          tags: {
            service: 'RequisitionNudgeService',
            operation: 'sendNudge',
          },
          extra: {
            submissionId,
            targetUserId,
            correlationId,
          },
        });
      }
    }

    // Record nudge + activity (FR-026); mail/SMS failures already captured above without rollback
    await this.prisma.$transaction(async (tx) => {
      await tx.requisitionNudge.create({
        data: {
          submissionId,
          createdBy: financeUserId,
          targetUserId,
          note: note.trim(),
          emailSent,
          emailSentAt: emailSent ? new Date() : null,
          emailFailure,
          smsSent,
          smsSentAt: smsSent ? new Date() : null,
          smsFailure,
        },
      });

      await this.activityService.logNudgeSent(
        submissionId,
        financeUserId,
        correlationId,
        note.trim(),
        emailSent,
        smsSent,
        tx,
      );
    });

    if (emailFailure) {
      await this.activityService.logNotificationFailed(
        submissionId,
        financeUserId,
        correlationId,
        'EMAIL',
        emailFailure,
        'requisition_nudge',
      );
    }
    if (smsFailure) {
      await this.activityService.logNotificationFailed(
        submissionId,
        financeUserId,
        correlationId,
        'SMS',
        smsFailure,
        'requisition_nudge_sms',
      );
    }

    this.logger.log(
      `[${correlationId}] Nudge sent for ${submission.shortNumber} (email=${emailSent}, sms=${smsSent})`,
    );
  }

  /**
   * Get user details from Supabase auth.users
   *
   * @param userId - User ID
   * @returns User with customer_id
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

  /**
   * Calculate days waiting since submission
   *
   * @param submittedAt - Submission date
   * @returns Number of days waiting
   */
  private getDaysWaiting(submittedAt: Date | null): number {
    if (!submittedAt) {
      return 0;
    }

    const now = new Date();
    const diffMs = now.getTime() - submittedAt.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    return diffDays;
  }
}
