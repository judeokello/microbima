import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ValidationException } from '../../exceptions/validation.exception';
import { RequisitionActivityService } from './requisition-activity.service';
import { RequisitionPurpose } from '@prisma/client';

/**
 * Service for managing requisition purposes with normalized deduplication.
 *
 * Purpose names are normalized (trim + lowercase) to prevent duplicates.
 * First spelling is preserved when duplicates are submitted.
 */
@Injectable()
export class RequisitionPurposeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activityService: RequisitionActivityService,
  ) {}

  /**
   * Normalize purpose name: trim and lowercase
   */
  normalizePurposeName(name: string): string {
    return name.trim().toLowerCase();
  }

  /**
   * Create a new purpose or reuse existing one with same normalized name.
   * Preserves first spelling when duplicate is submitted.
   *
   * @param name - Display name for the purpose
   * @param createdBy - User ID creating the purpose
   * @returns The purpose record (existing or newly created)
   * @throws ValidationException if name is empty after trim
   */
  async createOrReusePurpose(
    name: string,
    createdBy: string,
    correlationId = 'unknown',
  ): Promise<RequisitionPurpose> {
    const trimmed = name.trim();

    if (!trimmed) {
      throw ValidationException.forField('purpose', 'Purpose name cannot be empty');
    }

    const normalized = this.normalizePurposeName(trimmed);

    // Check for existing purpose with same normalized name
    const existing = await this.prisma.requisitionPurpose.findUnique({
      where: { nameNormalized: normalized },
    });

    if (existing) {
      // Reuse existing purpose (preserves first spelling)
      return existing;
    }

    // Create new purpose + activity (FR-026)
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.requisitionPurpose.create({
        data: {
          name: trimmed,
          nameNormalized: normalized,
          isActive: true,
          createdBy,
        },
      });

      await this.activityService.logPurposeAdded(
        created.id,
        created.name,
        createdBy,
        correlationId,
        tx,
      );

      return created;
    });
  }

  /**
   * Get all active purposes ordered by name
   */
  async getActivePurposes(): Promise<RequisitionPurpose[]> {
    return this.prisma.requisitionPurpose.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  /**
   * Deactivate a purpose (operator action via DB or future admin UI)
   */
  async deactivatePurpose(id: string): Promise<void> {
    await this.prisma.requisitionPurpose.update({
      where: { id },
      data: { isActive: false },
    });
  }
}
