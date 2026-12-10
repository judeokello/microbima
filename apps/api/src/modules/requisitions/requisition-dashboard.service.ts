import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SubmissionStatus } from '@prisma/client';

export interface StatusAggregate {
  status: SubmissionStatus;
  count: number;
  totalAmount: number;
}

export interface SlowItem {
  id: string;
  shortNumber: string;
  authorName: string;
  totalAmount: number;
  status: SubmissionStatus;
  currentStageHours: number;
}

export interface WeeklyMedian {
  weekStart: Date;
  weekEnd: Date;
  medianFirstApprovalHours: number | null;
  medianFinanceApprovalHours: number | null;
  medianPayoutHours: number | null;
}

export interface StaffDashboard {
  byStatus: StatusAggregate[];
}

export interface CompanyDashboard {
  byStatus: StatusAggregate[];
  slowItems: SlowItem[];
  weeklyMedians: WeeklyMedian[];
}

/**
 * Dashboard service for requisitions (US7).
 *
 * Staff dashboard: personal figures (own submissions only)
 * Company dashboard: CEO/finance/stand-in + root read-only (all submissions, 48h aging, week-on-week medians)
 *
 * Research D7: Week = Monday–Sunday UTC; aggregates on-read SQL
 */
@Injectable()
export class RequisitionDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Get staff personal dashboard (own submissions only)
   */
  async getStaffDashboard(userId: string): Promise<StaffDashboard> {
    const byStatus = await this.prisma.$queryRaw<
      Array<{ status: SubmissionStatus; count: bigint; totalAmount: bigint }>
    >`
      SELECT
        rs."status",
        COUNT(*)::bigint as "count",
        COALESCE(SUM(rl."amountKes"), 0)::bigint as "totalAmount"
      FROM "requisition_submissions" rs
      LEFT JOIN "requisition_lines" rl ON rl."submissionId" = rs.id
      WHERE rs."authorUserId" = ${userId}::uuid
      GROUP BY rs."status"
      ORDER BY rs."status"
    `;

    return {
      byStatus: byStatus.map((row) => ({
        status: row.status,
        count: Number(row.count),
        totalAmount: Number(row.totalAmount),
      })),
    };
  }

  /**
   * Get company dashboard (CEO/finance/stand-in + root read-only).
   *
   * Includes:
   * - Status aggregates
   * - Slow items (>48h in current stage)
   * - Week-on-week medians (UTC Monday-Sunday)
   */
  async getCompanyDashboard(): Promise<CompanyDashboard> {
    const byStatus = await this.prisma.$queryRaw<
      Array<{ status: SubmissionStatus; count: bigint; totalAmount: bigint }>
    >`
      SELECT
        rs."status",
        COUNT(*)::bigint as "count",
        COALESCE(SUM(rl."amountKes"), 0)::bigint as "totalAmount"
      FROM "requisition_submissions" rs
      LEFT JOIN "requisition_lines" rl ON rl."submissionId" = rs.id
      GROUP BY rs."status"
      ORDER BY rs."status"
    `;

    const slowItems = await this.prisma.$queryRaw<
      Array<{
        id: string;
        shortNumber: string;
        authorName: string;
        totalAmount: bigint;
        status: SubmissionStatus;
        currentStageHours: number;
      }>
    >`
      SELECT
        rs.id,
        rs."shortNumber",
        COALESCE(ba."displayName", 'Unknown') as "authorName",
        COALESCE(SUM(rl."amountKes"), 0)::bigint as "totalAmount",
        rs."status",
        EXTRACT(EPOCH FROM (NOW() - rs."updatedAt")) / 3600 as "currentStageHours"
      FROM "requisition_submissions" rs
      LEFT JOIN "brand_ambassadors" ba ON ba."userId" = rs."authorUserId"
      LEFT JOIN "requisition_lines" rl ON rl."submissionId" = rs.id
      WHERE rs."status" IN (
          'PENDING_FIRST_APPROVAL'::"SubmissionStatus",
          'PENDING_FINANCE'::"SubmissionStatus"
        )
        AND EXTRACT(EPOCH FROM (NOW() - rs."updatedAt")) / 3600 > 48
      GROUP BY rs.id, rs."shortNumber", ba."displayName", rs."status", rs."updatedAt"
      ORDER BY rs."updatedAt" ASC
    `;

    // Week = Monday–Sunday UTC (Postgres date_trunc('week') is Monday-based)
    const weeklyMedians = await this.prisma.$queryRaw<
      Array<{
        weekStart: Date;
        weekEnd: Date;
        medianFirstApprovalHours: number | null;
        medianFinanceApprovalHours: number | null;
        medianPayoutHours: number | null;
      }>
    >`
      WITH weeks AS (
        SELECT
          date_trunc('week', d.dt AT TIME ZONE 'UTC')::date as "weekStart",
          (date_trunc('week', d.dt AT TIME ZONE 'UTC') + INTERVAL '6 days 23 hours 59 minutes 59 seconds')::timestamp as "weekEnd"
        FROM generate_series(
          (NOW() AT TIME ZONE 'UTC') - INTERVAL '8 weeks',
          NOW() AT TIME ZONE 'UTC',
          INTERVAL '1 week'
        ) AS d(dt)
      ),
      submission_times AS (
        SELECT
          date_trunc('week', rs."submittedAt" AT TIME ZONE 'UTC')::date as "week",
          EXTRACT(EPOCH FROM (rs."firstApprovalCompletedAt" - rs."submittedAt")) / 3600 as "firstApprovalHours",
          EXTRACT(EPOCH FROM (rs."financeApprovalCompletedAt" - rs."firstApprovalCompletedAt")) / 3600 as "financeApprovalHours",
          EXTRACT(EPOCH FROM (rs."paidAt" - rs."financeApprovalCompletedAt")) / 3600 as "payoutHours"
        FROM "requisition_submissions" rs
        WHERE rs."submittedAt" IS NOT NULL
          AND rs."submittedAt" >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '8 weeks'
      )
      SELECT
        w."weekStart",
        w."weekEnd",
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY st."firstApprovalHours") as "medianFirstApprovalHours",
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY st."financeApprovalHours") as "medianFinanceApprovalHours",
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY st."payoutHours") as "medianPayoutHours"
      FROM weeks w
      LEFT JOIN submission_times st ON st."week" = w."weekStart"
      GROUP BY w."weekStart", w."weekEnd"
      ORDER BY w."weekStart" DESC
    `;

    return {
      byStatus: byStatus.map((row) => ({
        status: row.status,
        count: Number(row.count),
        totalAmount: Number(row.totalAmount),
      })),
      slowItems: slowItems.map((row) => ({
        id: row.id,
        shortNumber: row.shortNumber,
        authorName: row.authorName,
        totalAmount: Number(row.totalAmount),
        status: row.status,
        currentStageHours: Number(row.currentStageHours),
      })),
      weeklyMedians: weeklyMedians.map((row) => ({
        weekStart: row.weekStart,
        weekEnd: row.weekEnd,
        medianFirstApprovalHours: row.medianFirstApprovalHours
          ? Number(row.medianFirstApprovalHours)
          : null,
        medianFinanceApprovalHours: row.medianFinanceApprovalHours
          ? Number(row.medianFinanceApprovalHours)
          : null,
        medianPayoutHours: row.medianPayoutHours ? Number(row.medianPayoutHours) : null,
      })),
    };
  }
}
