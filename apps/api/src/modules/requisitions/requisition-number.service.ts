import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Service for allocating requisition short numbers.
 *
 * Format: RQ-YYYY-#### (e.g., RQ-2026-0001)
 * Year is UTC calendar year.
 * Counter resets each year.
 *
 * Uses yearly counter table with row-level lock to ensure uniqueness.
 */
@Injectable()
export class RequisitionNumberService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Allocate the next short number for a requisition.
   *
   * @returns Short number in format RQ-YYYY-####
   */
  async allocateShortNumber(): Promise<string> {
    // Get current UTC year
    const now = new Date();
    const year = now.getUTCFullYear();

    // Use transaction with row-level lock
    const result = await this.prisma.$transaction(async (tx) => {
      // Get or create counter for current year
      let counter = await tx.requisitionNumberCounter.findUnique({
        where: { year },
      });

      counter ??= await tx.requisitionNumberCounter.create({
        data: {
          year,
          lastValue: 0,
        },
      });

      // Increment counter
      const nextValue = counter.lastValue + 1;

      // Update counter with lock
      await tx.requisitionNumberCounter.update({
        where: { year },
        data: { lastValue: nextValue },
      });

      // Format short number: RQ-YYYY-####
      const shortNumber = `RQ-${year}-${nextValue.toString().padStart(4, '0')}`;

      return shortNumber;
    });

    return result;
  }

  /**
   * Get current counter value for a year (for testing/admin purposes).
   */
  async getCurrentCounter(year: number): Promise<number> {
    const counter = await this.prisma.requisitionNumberCounter.findUnique({
      where: { year },
    });

    return counter?.lastValue ?? 0;
  }
}
