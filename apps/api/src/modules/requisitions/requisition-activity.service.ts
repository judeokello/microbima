import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RequisitionActivityEvent, Prisma } from '@prisma/client';

export interface RecordActivityData {
  entityType: string;
  submissionId: string | null;
  lineId: string | null;
  actorUserId: string;
  fromState: string | null;
  toState: string | null;
  reason: string | null;
  correlationId: string | null;
  metadata?: any;
}

/**
 * Service for recording requisition activity/audit events.
 *
 * Activity MUST be recorded in the same transaction as the domain action.
 * If activity insert fails, the entire transaction should roll back.
 *
 * This implements the shared façade pattern for requisition_activity_events (accepted D3).
 */
@Injectable()
export class RequisitionActivityService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Record an activity event in the same transaction as the domain action.
   *
   * @param data - Activity data to record
   * @param tx - Optional transaction client (uses default prisma if not provided)
   * @returns The created activity event
   * @throws Error if activity insert fails (causing transaction rollback)
   */
  async recordActivity(
    data: RecordActivityData,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    const client = tx ?? this.prisma;

    return client.requisitionActivityEvent.create({
      data: {
        entityType: data.entityType,
        submissionId: data.submissionId,
        lineId: data.lineId,
        actorUserId: data.actorUserId,
        fromState: data.fromState,
        toState: data.toState,
        reason: data.reason,
        correlationId: data.correlationId,
        metadata: data.metadata ?? null,
      },
    });
  }

  /**
   * Get all activity events for a submission, ordered by creation time.
   */
  async getSubmissionActivity(submissionId: string): Promise<RequisitionActivityEvent[]> {
    return this.prisma.requisitionActivityEvent.findMany({
      where: { submissionId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * Get all activity events for a line, ordered by creation time.
   */
  async getLineActivity(lineId: string): Promise<RequisitionActivityEvent[]> {
    return this.prisma.requisitionActivityEvent.findMany({
      where: { lineId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * Log draft creation
   */
  async logDraftCreated(
    submissionId: string,
    userId: string,
    correlationId: string,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'REQUISITION_SUBMISSION',
        submissionId,
        lineId: null,
        actorUserId: userId,
        fromState: null,
        toState: 'DRAFT',
        reason: 'Draft created',
        correlationId,
      },
      tx
    );
  }

  /**
   * Log draft update
   */
  async logDraftUpdated(
    submissionId: string,
    userId: string,
    correlationId: string,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'REQUISITION_SUBMISSION',
        submissionId,
        lineId: null,
        actorUserId: userId,
        fromState: 'DRAFT',
        toState: 'DRAFT',
        reason: 'Draft updated',
        correlationId,
      },
      tx
    );
  }

  /**
   * Log draft deletion
   */
  async logDraftDeleted(
    submissionId: string,
    userId: string,
    correlationId: string,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'REQUISITION_SUBMISSION',
        submissionId,
        lineId: null,
        actorUserId: userId,
        fromState: 'DRAFT',
        toState: 'DELETED',
        reason: 'Draft deleted',
        correlationId,
      },
      tx
    );
  }

  /**
   * Log submission
   */
  async logSubmitted(
    submissionId: string,
    userId: string,
    correlationId: string,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'REQUISITION_SUBMISSION',
        submissionId,
        lineId: null,
        actorUserId: userId,
        fromState: 'DRAFT',
        toState: 'PENDING_FIRST_APPROVAL',
        reason: 'Submitted for approval',
        correlationId,
      },
      tx
    );
  }

  /**
   * Log withdrawal
   */
  async logWithdrawn(
    submissionId: string,
    userId: string,
    correlationId: string,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'REQUISITION_SUBMISSION',
        submissionId,
        lineId: null,
        actorUserId: userId,
        fromState: 'PENDING_FIRST_APPROVAL',
        toState: 'DRAFT',
        reason: 'Withdrawn before decision',
        correlationId,
      },
      tx
    );
  }

  /**
   * Log file upload
   */
  async logFileUploaded(
    submissionId: string,
    fileId: string,
    userId: string,
    correlationId: string,
    fileName: string,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'FILE',
        submissionId,
        lineId: null,
        actorUserId: userId,
        fromState: null,
        toState: 'UPLOADED',
        reason: 'File uploaded',
        correlationId,
        metadata: { fileId, fileName },
      },
      tx
    );
  }

  /**
   * Log file deletion
   */
  async logFileDeleted(
    submissionId: string,
    fileId: string,
    userId: string,
    correlationId: string,
    fileName: string,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'FILE',
        submissionId,
        lineId: null,
        actorUserId: userId,
        fromState: 'UPLOADED',
        toState: 'DELETED',
        reason: 'File deleted',
        correlationId,
        metadata: { fileId, fileName },
      },
      tx
    );
  }

  /**
   * Log line decision (first or finance stage)
   */
  async logLineDecided(
    submissionId: string,
    lineId: string,
    stage: 'FIRST' | 'FINANCE',
    deciderId: string,
    decision: 'APPROVED' | 'DECLINED' | 'PENDING',
    declineNote: string | undefined,
    correlationId: string,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    const reason = decision === 'DECLINED' && declineNote
      ? `${stage} ${decision}: ${declineNote}`
      : `${stage} ${decision}`;

    return this.recordActivity(
      {
        entityType: 'LINE_DECISION',
        submissionId,
        lineId,
        actorUserId: deciderId,
        fromState: 'PENDING',
        toState: decision,
        reason,
        correlationId,
        metadata: { stage, decision, declineNote },
      },
      tx
    );
  }

  /**
   * Log line resubmit after decline
   */
  async logLineResubmitted(
    submissionId: string,
    lineId: string,
    userId: string,
    correlationId: string,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'LINE_RESUBMIT',
        submissionId,
        lineId,
        actorUserId: userId,
        fromState: 'DECLINED',
        toState: 'PENDING',
        reason: 'Line corrected and resubmitted',
        correlationId,
      },
      tx
    );
  }

  /**
   * Log payout recorded
   */
  async logPayoutRecorded(
    submissionId: string,
    recordedBy: string,
    method: string,
    amount: number,
    correlationId: string,
    tx?: Prisma.TransactionClient
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'PAYOUT',
        submissionId,
        lineId: null,
        actorUserId: recordedBy,
        fromState: 'READY_TO_PAY',
        toState: 'PAID',
        reason: `Payout recorded via ${method}: KES ${amount.toLocaleString()}`,
        correlationId,
        metadata: { method, amount },
      },
      tx
    );
  }

  /**
   * Log approval-setup change (not tied to a submission). Visible to finance/CEO/root only (FR-026).
   */
  async logSetupChanged(
    actorUserId: string,
    correlationId: string,
    changes: Record<string, unknown>,
    tx?: Prisma.TransactionClient,
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'SETUP',
        submissionId: null,
        lineId: null,
        actorUserId,
        fromState: 'SETUP',
        toState: 'SETUP_UPDATED',
        reason: 'Approval setup changed',
        correlationId,
        metadata: { changes },
      },
      tx,
    );
  }

  /**
   * Log nudge sent
   */
  async logNudgeSent(
    submissionId: string,
    actorUserId: string,
    correlationId: string,
    note: string,
    emailSent: boolean,
    smsSent: boolean,
    tx?: Prisma.TransactionClient,
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'NUDGE',
        submissionId,
        lineId: null,
        actorUserId,
        fromState: 'PENDING_FIRST_APPROVAL',
        toState: 'NUDGED',
        reason: note,
        correlationId,
        metadata: { emailSent, smsSent },
      },
      tx,
    );
  }

  /**
   * Log purpose added (shared list). Not a setup-change for visibility rules.
   */
  async logPurposeAdded(
    purposeId: string,
    purposeName: string,
    actorUserId: string,
    correlationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<RequisitionActivityEvent> {
    return this.recordActivity(
      {
        entityType: 'PURPOSE',
        submissionId: null,
        lineId: null,
        actorUserId,
        fromState: null,
        toState: 'CREATED',
        reason: `Purpose added: ${purposeName}`,
        correlationId,
        metadata: { purposeId, purposeName },
      },
      tx,
    );
  }

  /**
   * Log notification send failure (domain action already committed; FR-022 / FR-026).
   */
  async logNotificationFailed(
    submissionId: string | null,
    actorUserId: string,
    correlationId: string,
    channel: 'EMAIL' | 'SMS',
    failureReason: string,
    templateKey?: string,
  ): Promise<RequisitionActivityEvent | null> {
    try {
      return await this.recordActivity({
        entityType: 'NOTIFICATION',
        submissionId,
        lineId: null,
        actorUserId,
        fromState: null,
        toState: 'SEND_FAILED',
        reason: failureReason,
        correlationId,
        metadata: { channel, templateKey },
      });
    } catch (_error) {
      // Never fail the caller because audit of a failed send failed
      return null;
    }
  }

  /**
   * Setup-change activity (entityType SETUP), newest first.
   */
  async getSetupActivity(): Promise<RequisitionActivityEvent[]> {
    return this.prisma.requisitionActivityEvent.findMany({
      where: { entityType: 'SETUP' },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  /**
   * Filter submission activity for the viewer (FR-026: setup rows only for finance/CEO/root).
   */
  filterActivityForViewer(
    events: RequisitionActivityEvent[],
    canViewSetupActivity: boolean,
  ): RequisitionActivityEvent[] {
    if (canViewSetupActivity) {
      return events;
    }
    return events.filter((e) => e.entityType !== 'SETUP');
  }
}
