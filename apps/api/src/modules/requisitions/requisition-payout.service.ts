import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RequisitionActivityService } from './requisition-activity.service';
import { ValidationException } from '../../exceptions/validation.exception';
import { ErrorCodes } from '../../enums/error-codes.enum';
import { SubmissionStatus, LineDecision, PayoutMethod } from '@prisma/client';

export interface PayoutData {
  method: PayoutMethod;
  paidAt: Date;
  payeeName: string;
  mpesaReference?: string;
  mpesaPhone?: string;
  chequeNumber?: string;
  chequeDate?: Date;
}

/**
 * Service for recording requisition payouts.
 *
 * User Story 3: Record the payout
 *
 * Key responsibilities:
 * - Record M-Pesa or cheque payout (FR-015)
 * - Calculate amount as sum of finance-approved lines
 * - Refuse payout while pending lines exist
 * - Refuse stand-in from recording payout (FR-018)
 * - Update submission status to PAID
 * - Log activity
 */
@Injectable()
export class RequisitionPayoutService {
  private readonly logger = new Logger(RequisitionPayoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly activityService: RequisitionActivityService,
  ) {}

  /**
   * Record a payout for a submission.
   *
   * FR-015: Finance records one M-Pesa or cheque payout
   * FR-018: Stand-in cannot record payout
   *
   * @param submissionId Submission ID
   * @param payoutData Payout details
   * @param financeUserId Finance user ID
   * @param correlationId Request correlation ID
   * @throws ValidationException if validation fails
   */
  async recordPayout(
    submissionId: string,
    payoutData: PayoutData,
    financeUserId: string,
    correlationId: string,
  ): Promise<void> {
    // Load submission with lines and payout
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: submissionId },
      include: {
        lines: true,
        payout: true,
      },
    });

    if (!submission) {
      throw ValidationException.forField('submission', 'Submission not found', ErrorCodes.NOT_FOUND);
    }

    const validationErrors: Record<string, string> = {};

    // FR-015: Must be READY_TO_PAY
    if (submission.status !== SubmissionStatus.READY_TO_PAY) {
      validationErrors['status'] =
        'Submission must be in READY_TO_PAY status to record payout';
    }

    // FR-015: Cannot pay if already paid
    if (submission.payout) {
      validationErrors['payout'] = 'Payout already recorded for this submission';
    }

    // Check for pending lines
    const pendingLines = submission.lines.filter(
      (line) =>
        line.firstDecision === LineDecision.PENDING ||
        (line.firstDecision === LineDecision.APPROVED &&
          line.financeDecision === LineDecision.PENDING),
    );

    if (pendingLines.length > 0) {
      validationErrors['lines'] =
        `Cannot record payout while ${pendingLines.length} line(s) are still pending`;
    }

    // Validate method-specific fields
    if (payoutData.method === PayoutMethod.MPESA) {
      if (!payoutData.mpesaReference?.trim()) {
        validationErrors['mpesaReference'] = 'M-Pesa reference is required for MPESA method';
      }
      if (!payoutData.mpesaPhone?.trim()) {
        validationErrors['mpesaPhone'] = 'M-Pesa phone is required for MPESA method';
      }
    } else if (payoutData.method === PayoutMethod.CHEQUE) {
      if (!payoutData.chequeNumber?.trim()) {
        validationErrors['chequeNumber'] = 'Cheque number is required for CHEQUE method';
      }
      if (!payoutData.chequeDate) {
        validationErrors['chequeDate'] = 'Cheque date is required for CHEQUE method';
      }
    }

    if (Object.keys(validationErrors).length > 0) {
      throw ValidationException.withMultipleErrors(validationErrors);
    }

    // Calculate amount as sum of finance-approved lines only
    const approvedLines = submission.lines.filter(
      (line) =>
        line.firstDecision === LineDecision.APPROVED &&
        line.financeDecision === LineDecision.APPROVED,
    );

    const totalAmount = approvedLines.reduce((sum, line) => sum + line.amountKes, 0);

    if (totalAmount === 0) {
      throw ValidationException.forField(
        'amount',
        'No approved lines to pay',
        ErrorCodes.VALIDATION_ERROR,
      );
    }

    // Record payout in transaction
    await this.prisma.$transaction(async (tx) => {
      // Create payout record
      await tx.requisitionPayout.create({
        data: {
          submissionId,
          method: payoutData.method,
          amountKes: totalAmount,
          payeeName: payoutData.payeeName,
          paidAt: payoutData.paidAt,
          mpesaReference: payoutData.mpesaReference?.trim() || null,
          mpesaPhone: payoutData.mpesaPhone?.trim() || null,
          chequeNumber: payoutData.chequeNumber?.trim() || null,
          chequeDate: payoutData.chequeDate || null,
          recordedBy: financeUserId,
        },
      });

      // Update submission status to PAID
      await tx.requisitionSubmission.update({
        where: { id: submissionId },
        data: {
          status: SubmissionStatus.PAID,
          paidAt: payoutData.paidAt,
        },
      });

      // Log activity
      await this.activityService.logPayoutRecorded(
        submissionId,
        financeUserId,
        payoutData.method,
        totalAmount,
        correlationId,
        tx,
      );
    });

    this.logger.log(
      `💰 Payout recorded for ${submission.shortNumber} by ${financeUserId}: ${payoutData.method} ${totalAmount} KES`,
    );
  }
}
