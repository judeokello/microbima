import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RequisitionActionToken, SubmissionStatus } from '@prisma/client';
import { randomBytes } from 'crypto';

export type ActionType = 'APPROVE' | 'DECLINE';

export interface TokenValidationResult {
  valid: boolean;
  error?: string;
  submissionId?: string;
  action?: ActionType;
  submission?: any;
}

/**
 * Service for managing action tokens for email approve/decline links
 *
 * US6: Opaque one-time tokens for email actions
 * - GET no-op (validation doesn't mutate)
 * - Tokens expire after 7 days
 * - Stale after submission withdrawn
 * - Used flag prevents reuse
 */
@Injectable()
export class RequisitionActionTokenService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Create an opaque one-time action token
   *
   * @param submissionId - Requisition submission ID
   * @param action - APPROVE or DECLINE
   * @param targetUserId - User who can use this token
   * @returns Opaque token string
   */
  async createActionToken(
    submissionId: string,
    action: ActionType,
    targetUserId: string,
  ): Promise<string> {
    // Generate opaque token (cryptographically secure random)
    const token = this.generateOpaqueToken();

    // Tokens expire after 7 days
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    const actionToken = await this.prisma.requisitionActionToken.create({
      data: {
        token,
        submissionId,
        action,
        targetUserId,
        expiresAt,
        used: false,
      },
    });

    return actionToken.token;
  }

  /**
   * Validate an action token (GET no-op - does NOT mutate)
   *
   * US6: GET no-op requirement - validation is read-only
   *
   * @param token - Token string from email link
   * @param userId - Current user ID
   * @returns Validation result with submission details if valid
   */
  async validateToken(token: string, userId: string): Promise<TokenValidationResult> {
    // Find token (read-only - no mutation)
    const actionToken = await this.prisma.requisitionActionToken.findUnique({
      where: { token },
    });

    if (!actionToken) {
      return {
        valid: false,
        error: 'Token not found or invalid',
      };
    }

    // Check if token already used
    if (actionToken.used) {
      return {
        valid: false,
        error: 'This link has already been used',
      };
    }

    // Check if token expired
    if (actionToken.expiresAt < new Date()) {
      return {
        valid: false,
        error: 'This link has expired',
      };
    }

    // Check if user matches target
    if (actionToken.targetUserId !== userId) {
      return {
        valid: false,
        error: 'You are not authorized to use this link',
      };
    }

    // Check if submission exists and is not withdrawn
    const submission = await this.prisma.requisitionSubmission.findUnique({
      where: { id: actionToken.submissionId },
      include: {
        lines: true,
      },
    });

    if (!submission) {
      return {
        valid: false,
        error: 'Submission not found',
      };
    }

    // US6: Stale token after withdraw
    if (submission.status === SubmissionStatus.DRAFT) {
      return {
        valid: false,
        error: 'This submission has been withdrawn',
      };
    }

    // Check if submission is already decided or closed
    const isFirstApprovalStage =
      submission.status === SubmissionStatus.PENDING_FIRST_APPROVAL;
    const isFinanceApprovalStage = submission.status === SubmissionStatus.PENDING_FINANCE;

    if (!isFirstApprovalStage && !isFinanceApprovalStage) {
      return {
        valid: false,
        error: 'This submission is no longer pending approval',
      };
    }

    return {
      valid: true,
      submissionId: actionToken.submissionId,
      action: actionToken.action as ActionType,
      submission,
    };
  }

  /**
   * Mark token as used (called after confirm action)
   *
   * @param token - Token string
   */
  async markTokenUsed(token: string): Promise<void> {
    await this.prisma.requisitionActionToken.update({
      where: { token },
      data: {
        used: true,
        usedAt: new Date(),
      },
    });
  }

  /**
   * Generate cryptographically secure opaque token
   *
   * @returns 32-byte random token as hex string
   */
  private generateOpaqueToken(): string {
    // 32 bytes = 256 bits of randomness
    return randomBytes(32).toString('hex');
  }

  /**
   * Create tokens for a submission (approve + decline)
   *
   * @param submissionId - Requisition submission ID
   * @param targetUserId - User who can use these tokens
   * @returns Object with approve and decline token strings
   */
  async createTokensForSubmission(
    submissionId: string,
    targetUserId: string,
  ): Promise<{ approveToken: string; declineToken: string }> {
    const approveToken = await this.createActionToken(submissionId, 'APPROVE', targetUserId);
    const declineToken = await this.createActionToken(submissionId, 'DECLINE', targetUserId);

    return {
      approveToken,
      declineToken,
    };
  }
}
