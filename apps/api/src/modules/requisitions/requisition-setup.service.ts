import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RequisitionActivityService } from './requisition-activity.service';
import { RequisitionApprovalSetup } from '@prisma/client';

export interface UpdateSetupDto {
  financeStandInUserId?: string | null;
  ceoOwnFirstApproverUserId?: string | null;
  financeOwnSecondApproverUserId?: string | null;
  ceoUnavailable?: boolean;
  ceoUnavailableFrom?: Date | null;
  ceoUnavailableTo?: Date | null;
  smsNudgeEnabled?: boolean;
}

/**
 * Service for managing requisition approval setup.
 *
 * Setup configuration (singleton-ish row id=1):
 * - Finance stand-in user (not CEO, not finance role holder)
 * - CEO-own first approver (when CEO submits, not finance)
 * - Finance-own second approver (when finance submits)
 * - CEO unavailable flag and/or date range
 * - SMS nudge enabled flag (default false)
 */
@Injectable()
export class RequisitionSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activityService: RequisitionActivityService,
  ) {}

  /**
   * Get current approval setup (creates default if not exists)
   */
  async getSetup(): Promise<RequisitionApprovalSetup> {
    const setup = await this.prisma.requisitionApprovalSetup.findUnique({
      where: { id: 1 },
    });

    if (setup) {
      return setup;
    }

    // Create default setup if not exists
    return this.prisma.requisitionApprovalSetup.create({
      data: {
        id: 1,
        financeStandInUserId: null,
        ceoOwnFirstApproverUserId: null,
        financeOwnSecondApproverUserId: null,
        ceoUnavailable: false,
        ceoUnavailableFrom: null,
        ceoUnavailableTo: null,
        smsNudgeEnabled: false,
        updatedBy: 'system',
      },
    });
  }

  /**
   * Update approval setup.
   *
   * @param data - Partial setup data to update
   * @param updatedBy - User ID performing the update
   * @returns Updated setup
   */
  async updateSetup(
    data: UpdateSetupDto,
    updatedBy: string,
    correlationId = 'unknown',
  ): Promise<RequisitionApprovalSetup> {
    // Ensure setup exists
    await this.getSetup();

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.requisitionApprovalSetup.update({
        where: { id: 1 },
        data: {
          ...data,
          updatedBy,
        },
      });

      await this.activityService.logSetupChanged(
        updatedBy,
        correlationId,
        data as Record<string, unknown>,
        tx,
      );

      return updated;
    });
  }

  /**
   * Check if CEO is currently unavailable based on flag and date range.
   */
  async isCeoUnavailable(): Promise<boolean> {
    const setup = await this.getSetup();

    if (!setup.ceoUnavailable) {
      return false;
    }

    // If dates are set, check if current date is within range
    if (setup.ceoUnavailableFrom && setup.ceoUnavailableTo) {
      const now = new Date();
      const from = new Date(setup.ceoUnavailableFrom);
      const to = new Date(setup.ceoUnavailableTo);

      // Set times to start/end of day in UTC
      from.setUTCHours(0, 0, 0, 0);
      to.setUTCHours(23, 59, 59, 999);

      return now >= from && now <= to;
    }

    // If no dates, just use the flag
    return setup.ceoUnavailable;
  }

  /**
   * Get finance stand-in user ID if set.
   */
  async getFinanceStandInUserId(): Promise<string | null> {
    const setup = await this.getSetup();
    return setup.financeStandInUserId;
  }

  /**
   * Get CEO-own first approver user ID if set.
   */
  async getCeoOwnFirstApproverUserId(): Promise<string | null> {
    const setup = await this.getSetup();
    return setup.ceoOwnFirstApproverUserId;
  }

  /**
   * Get finance-own second approver user ID if set.
   */
  async getFinanceOwnSecondApproverUserId(): Promise<string | null> {
    const setup = await this.getSetup();
    return setup.financeOwnSecondApproverUserId;
  }

  /**
   * Check if SMS nudge is enabled.
   */
  async isSmsNudgeEnabled(): Promise<boolean> {
    const setup = await this.getSetup();
    return setup.smsNudgeEnabled;
  }

  /**
   * Resolve the Auth user id that currently holds a portal role in user_metadata.roles.
   */
  async findUserIdByRole(role: string): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT u.id::text as id
      FROM auth.users u
      WHERE EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(
          COALESCE(u.raw_user_meta_data->'roles', '[]'::jsonb)
        ) AS role_elem(role)
        WHERE role_elem.role = ${role}
      )
      ORDER BY u.created_at ASC
      LIMIT 1
    `;
    return rows[0]?.id ?? null;
  }

  async getCeoUserId(): Promise<string | null> {
    return this.findUserIdByRole('ceo');
  }

  async getFinanceUserId(): Promise<string | null> {
    return this.findUserIdByRole('finance');
  }

  /**
   * Human label for a user: brand_ambassadors.displayName, else email, else truncated id.
   */
  async resolveUserLabel(userId: string | null | undefined): Promise<string | null> {
    if (!userId) return null;
    const rows = await this.prisma.$queryRaw<
      Array<{ displayName: string | null; email: string | null }>
    >`
      SELECT ba."displayName", u.email
      FROM auth.users u
      LEFT JOIN brand_ambassadors ba ON ba."userId" = u.id
      WHERE u.id = ${userId}::uuid
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) return userId;
    const name = row.displayName?.trim();
    if (name) return name;
    if (row.email?.trim()) return row.email.trim();
    return userId;
  }

  /**
   * Get effective first approver for a submission
   *
   * Logic:
   * - Named approver (CEO unavailable) → that user
   * - CEO's own submission → ceoOwnFirstApproverUserId
   * - Otherwise → user with ceo role
   */
  async getEffectiveFirstApprover(submission: {
    namedFirstApproverUserId?: string | null;
    authorUserId?: string | null;
  }): Promise<string | null> {
    if (submission.namedFirstApproverUserId) {
      return submission.namedFirstApproverUserId;
    }

    const ceoUserId = await this.getCeoUserId();
    if (ceoUserId && submission.authorUserId && submission.authorUserId === ceoUserId) {
      return this.getCeoOwnFirstApproverUserId();
    }

    return ceoUserId;
  }

  /**
   * Get effective finance approver for a submission
   *
   * Logic:
   * - Finance's own submission → financeOwnSecondApproverUserId
   * - Otherwise → user with finance role (stand-in may also act; checked separately)
   */
  async getEffectiveFinanceApprover(submission?: {
    authorUserId?: string | null;
  }): Promise<string | null> {
    const financeUserId = await this.getFinanceUserId();
    if (
      financeUserId &&
      submission?.authorUserId &&
      submission.authorUserId === financeUserId
    ) {
      return this.getFinanceOwnSecondApproverUserId();
    }
    return financeUserId;
  }

  /**
   * Check if user is finance stand-in
   */
  async isFinanceStandIn(userId: string): Promise<boolean> {
    const standInId = await this.getFinanceStandInUserId();
    return standInId === userId;
  }

  /**
   * Check if user is CEO-own approver
   */
  async isCeoOwnApprover(userId: string): Promise<boolean> {
    const approverId = await this.getCeoOwnFirstApproverUserId();
    return approverId === userId;
  }

  /**
   * Check if user is finance-own second approver
   */
  async isFinanceOwnApprover(userId: string): Promise<boolean> {
    const approverId = await this.getFinanceOwnSecondApproverUserId();
    return approverId === userId;
  }

  /**
   * Active portal staff candidates for setup / named-approver pickers.
   * Labels come from brand_ambassadors.displayName; roles from auth.users metadata.
   */
  async listApproverCandidates(): Promise<
    Array<{
      userId: string;
      displayName: string;
      phoneNumber: string | null;
      roles: string[];
    }>
  > {
    const rows = await this.prisma.$queryRaw<
      Array<{
        userId: string;
        displayName: string;
        phoneNumber: string | null;
        roles: unknown;
      }>
    >`
      SELECT
        ba."userId"::text as "userId",
        ba."displayName",
        ba."phoneNumber",
        COALESCE(u.raw_user_meta_data->'roles', '[]'::jsonb) as roles
      FROM brand_ambassadors ba
      LEFT JOIN auth.users u ON u.id = ba."userId"
      WHERE ba."isActive" = true
      ORDER BY ba."displayName" ASC
    `;

    return rows.map((row) => ({
      userId: row.userId,
      displayName: row.displayName,
      phoneNumber: row.phoneNumber,
      roles: Array.isArray(row.roles)
        ? row.roles.map(String)
        : typeof row.roles === 'string'
          ? (() => {
              try {
                const parsed = JSON.parse(row.roles) as unknown;
                return Array.isArray(parsed) ? parsed.map(String) : [];
              } catch {
                return [];
              }
            })()
          : [],
    }));
  }
}
