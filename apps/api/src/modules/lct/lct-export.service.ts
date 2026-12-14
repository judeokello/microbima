import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  DependantRelationship,
  LctExportBatchStatus,
  LctPendingAction,
  LctSubjectType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SmtpEmailService } from '../messaging/providers/email-smtp.service';
import { ErrorCodes } from '../../enums/error-codes.enum';
import { ValidationException } from '../../exceptions/validation.exception';
import { buildLctCsv } from './lct-csv.builder';
import { LctStorageService } from './lct-storage.service';
import { LctSyncService } from './lct-sync.service';
import {
  buildLctExportSubject,
  formatLctDob,
  formatLctGender,
  formatLctPhone,
  LCT_PENDING_REASONS,
  LCT_TEMPLATE_KEY,
  LctMemberSyncIntent,
  normalizeEmailList,
  sortLctExportIntents,
  sortLctPendingDependants,
  toTitleCase,
} from './lct.types';
import {
  formatLctIdNumber,
  getMissingRequiredFields,
  isLctDependantExportEligible,
  relationshipToEntityKind,
} from '../missing-requirements/completeness.util';

const ADMIN_ROLE = 'registration_admin';

/** Pending tab: page size is principal groups (dependants ride along). */
export const LCT_PENDING_PAGE_SIZE = 10;
/** History / Errors tabs: flat row page size. */
export const LCT_HISTORY_PAGE_SIZE = 30;
export const LCT_ERRORS_PAGE_SIZE = 30;

type LctPendingFilters = {
  name?: string;
  idNumber?: string;
  memberNumber?: string;
  phone?: string;
  product?: string;
  scheme?: string;
  page?: number;
  pageSize?: number;
};

type GroupKey = { customerId: string; policyId: string };

function normalizePage(page?: number): number {
  const n = Number(page);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

function normalizePageSize(pageSize: number | undefined, fallback: number, max: number): number {
  const n = Number(pageSize);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(max, Math.floor(n));
}

function paginationMeta(total: number, page: number, pageSize: number) {
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const safePage = totalPages === 0 ? 1 : Math.min(page, totalPages);
  return { page: safePage, pageSize, total, totalPages };
}

@Injectable()
export class LctExportService {
  private readonly logger = new Logger(LctExportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: LctStorageService,
    private readonly sync: LctSyncService,
    private readonly smtp: SmtpEmailService
  ) {}

  assertAdmin(roles: string[]): void {
    if (!roles.includes(ADMIN_ROLE)) {
      throw new ForbiddenException('Registration admin access required');
    }
  }

  private pendingTargetWhere(): Prisma.LctMemberSyncTargetWhereInput {
    return {
      pendingAction: { not: null },
      openBatchId: null,
      customer: { isTestUser: false },
      OR: [{ errorCode: null }, { errorCode: 'MISSING_SPOUSE_ID' }],
    };
  }

  private hasPendingTextFilters(filters: LctPendingFilters): boolean {
    return Boolean(
      filters.name?.trim() ||
        filters.idNumber?.trim() ||
        filters.memberNumber?.trim() ||
        filters.phone?.trim() ||
        filters.product?.trim() ||
        filters.scheme?.trim()
    );
  }

  /**
   * Pending LCT exports grouped by principal (customerId + policyId).
   * Paginated by principal group (default 10). Search is global across pending;
   * a dependant match still returns the whole household group.
   */
  async getPending(filters: LctPendingFilters) {
    const pageSize = normalizePageSize(filters.pageSize, LCT_PENDING_PAGE_SIZE, 50);
    let page = normalizePage(filters.page);

    const openBatch = await this.prisma.lctExportBatch.findFirst({
      where: { status: LctExportBatchStatus.EXPORTED },
      orderBy: { exportedAt: 'desc' },
    });

    let pageKeys: GroupKey[];
    let totalGroups: number;

    if (!this.hasPendingTextFilters(filters)) {
      const countRows = await this.prisma.$queryRaw<Array<{ count: bigint | number }>>`
        SELECT COUNT(*)::bigint AS count
        FROM (
          SELECT t."customerId", t."policyId"
          FROM lct_member_sync_targets t
          INNER JOIN customers c ON c.id = t."customerId"
          WHERE t."pendingAction" IS NOT NULL
            AND t."openBatchId" IS NULL
            AND c."isTestUser" = false
            AND (t."errorCode" IS NULL OR t."errorCode" = 'MISSING_SPOUSE_ID')
          GROUP BY t."customerId", t."policyId"
        ) g
      `;
      totalGroups = Number(countRows[0]?.count ?? 0);
      const meta = paginationMeta(totalGroups, page, pageSize);
      page = meta.page;
      const offset = (page - 1) * pageSize;
      pageKeys =
        totalGroups === 0
          ? []
          : await this.prisma.$queryRaw<GroupKey[]>`
              SELECT t."customerId", t."policyId"
              FROM lct_member_sync_targets t
              INNER JOIN customers c ON c.id = t."customerId"
              WHERE t."pendingAction" IS NOT NULL
                AND t."openBatchId" IS NULL
                AND c."isTestUser" = false
                AND (t."errorCode" IS NULL OR t."errorCode" = 'MISSING_SPOUSE_ID')
              GROUP BY t."customerId", t."policyId"
              ORDER BY t."customerId" ASC, t."policyId" ASC
              LIMIT ${pageSize} OFFSET ${offset}
            `;
    } else {
      const allKeys = await this.findMatchingPendingGroupKeys(filters);
      totalGroups = allKeys.length;
      const meta = paginationMeta(totalGroups, page, pageSize);
      page = meta.page;
      const start = (page - 1) * pageSize;
      pageKeys = allKeys.slice(start, start + pageSize);
    }

    const groups =
      pageKeys.length === 0 ? [] : await this.buildPendingGroupsForKeys(pageKeys);

    return {
      groups,
      openBatch,
      pagination: paginationMeta(totalGroups, page, pageSize),
    };
  }

  /** Ordered distinct group keys whose household has at least one row matching filters. */
  private async findMatchingPendingGroupKeys(filters: LctPendingFilters): Promise<GroupKey[]> {
    const targets = await this.prisma.lctMemberSyncTarget.findMany({
      where: this.pendingTargetWhere(),
      include: {
        policy: {
          select: {
            id: true,
            productName: true,
            staffNumber: true,
            status: true,
            policyNumber: true,
            packageId: true,
            customerId: true,
          },
        },
      },
      orderBy: [{ customerId: 'asc' }, { subjectType: 'asc' }, { memberNumber: 'asc' }],
    });

    const enriched = await this.enrichPendingTargets(targets);
    const nameQ = filters.name?.trim().toLowerCase();
    const idQ = filters.idNumber?.trim().toLowerCase();
    const memberQ = filters.memberNumber?.trim().toLowerCase();
    const phoneQ = filters.phone?.trim();
    const productQ = filters.product?.trim().toLowerCase();
    const schemeQ = filters.scheme?.trim().toLowerCase();

    const matchingKeys = new Set<string>();
    for (const row of enriched) {
      if (nameQ && !row.personName.toLowerCase().includes(nameQ)) continue;
      if (idQ && !row.idNumber.toLowerCase().includes(idQ)) continue;
      if (memberQ && !row.memberNumber.toLowerCase().includes(memberQ)) continue;
      if (phoneQ && !row.phone.includes(phoneQ)) continue;
      if (productQ && !row.productName.toLowerCase().includes(productQ)) continue;
      if (schemeQ && !row.schemeName.toLowerCase().includes(schemeQ)) continue;
      matchingKeys.add(`${row.customerId}:${row.policyId}`);
    }

    const ordered: GroupKey[] = [];
    const seen = new Set<string>();
    for (const t of targets) {
      const key = `${t.customerId}:${t.policyId}`;
      if (!matchingKeys.has(key) || seen.has(key)) continue;
      seen.add(key);
      ordered.push({ customerId: t.customerId, policyId: t.policyId });
    }
    return ordered;
  }

  private async buildPendingGroupsForKeys(pageKeys: GroupKey[]) {
    const targets = await this.prisma.lctMemberSyncTarget.findMany({
      where: {
        AND: [
          this.pendingTargetWhere(),
          {
            OR: pageKeys.map((k) => ({
              customerId: k.customerId,
              policyId: k.policyId,
            })),
          },
        ],
      },
      include: {
        policy: {
          select: {
            id: true,
            productName: true,
            staffNumber: true,
            status: true,
            policyNumber: true,
            packageId: true,
            customerId: true,
          },
        },
      },
      orderBy: [{ customerId: 'asc' }, { subjectType: 'asc' }, { memberNumber: 'asc' }],
    });

    const enriched = await this.enrichPendingTargets(targets);
    const groups = new Map<
      string,
      {
        principal: (typeof enriched)[0] | null;
        dependants: typeof enriched;
        policyId: string;
        customerId: string;
      }
    >();

    for (const key of pageKeys) {
      groups.set(`${key.customerId}:${key.policyId}`, {
        principal: null,
        dependants: [],
        policyId: key.policyId,
        customerId: key.customerId,
      });
    }

    for (const row of enriched) {
      const key = `${row.customerId}:${row.policyId}`;
      const g = groups.get(key);
      if (!g) continue;
      if (row.subjectType === LctSubjectType.PRINCIPAL) {
        g.principal = row;
      } else {
        g.dependants.push(row);
      }
    }

    for (const g of groups.values()) {
      g.dependants = sortLctPendingDependants(g.dependants);
    }

    return pageKeys.map((k) => groups.get(`${k.customerId}:${k.policyId}`)!).filter(Boolean);
  }

  private async enrichPendingTargets(
    targets: Array<{
      id: string;
      policyId: string;
      memberNumber: string;
      subjectType: LctSubjectType;
      customerId: string;
      dependantId: string | null;
      pendingAction: LctPendingAction | null;
      pendingReasons: string[];
      pendingSince: Date | null;
      policy: {
        id: string;
        productName: string;
        staffNumber: string | null;
        status: string;
        policyNumber: string | null;
        packageId: number;
        customerId: string;
      };
    }>
  ) {
    const customerIds = [...new Set(targets.map((t) => t.customerId))];
    const customers = customerIds.length
      ? await this.prisma.customer.findMany({
          where: { id: { in: customerIds } },
          select: {
            id: true,
            firstName: true,
            middleName: true,
            lastName: true,
            phoneNumber: true,
            idNumber: true,
            email: true,
            dateOfBirth: true,
            gender: true,
          },
        })
      : [];
    const customerMap = new Map(customers.map((c) => [c.id, c]));

    const dependantIds = targets
      .map((t) => t.dependantId)
      .filter((id): id is string => !!id);
    const dependants = dependantIds.length
      ? await this.prisma.dependant.findMany({
          where: { id: { in: dependantIds } },
        })
      : [];
    const dependantMap = new Map(dependants.map((d) => [d.id, d]));

    const schemeNameByPolicyId = await this.resolveSchemeNamesByPolicy(
      targets.map((t) => ({
        policyId: t.policyId,
        customerId: t.policy.customerId,
        packageId: t.policy.packageId,
      }))
    );

    return targets.map((t) => {
      const customer = customerMap.get(t.customerId);
      const dependant = t.dependantId ? dependantMap.get(t.dependantId) : null;
      const personName = dependant
        ? [dependant.firstName, dependant.middleName, dependant.lastName].filter(Boolean).join(' ')
        : customer
          ? [customer.firstName, customer.middleName, customer.lastName].filter(Boolean).join(' ')
          : '';
      const rawId = dependant?.idNumber ?? customer?.idNumber ?? '';
      const idNumber = formatLctIdNumber(rawId);
      const principalPhone = formatLctPhone(customer?.phoneNumber);
      const relationship =
        t.subjectType === LctSubjectType.PRINCIPAL
          ? 'PRINCIPAL'
          : dependant?.relationship === DependantRelationship.SPOUSE
            ? 'SPOUSE'
            : dependant?.relationship === DependantRelationship.CHILD
              ? 'CHILD'
              : (dependant?.relationship ?? 'DEPENDANT');
      let phone = principalPhone;
      if (relationship === 'SPOUSE') {
        phone = formatLctPhone(dependant?.phoneNumber) || principalPhone;
      } else if (relationship === 'CHILD') {
        phone = principalPhone;
      }

      let exportEligible = true;
      let missingFields: string[] = [];
      if (t.subjectType === LctSubjectType.DEPENDANT && dependant) {
        const kind = relationshipToEntityKind(dependant.relationship);
        missingFields = kind ? getMissingRequiredFields(kind, dependant) : [];
        exportEligible = isLctDependantExportEligible(dependant.relationship, dependant);
      }

      const pendingReasons = [...(t.pendingReasons ?? [])];
      if (!exportEligible && !pendingReasons.includes(LCT_PENDING_REASONS.MISSING_INFO)) {
        pendingReasons.push(LCT_PENDING_REASONS.MISSING_INFO);
      }

      return {
        id: t.id,
        policyId: t.policyId,
        memberNumber: t.memberNumber,
        subjectType: t.subjectType,
        customerId: t.customerId,
        dependantId: t.dependantId,
        pendingAction: t.pendingAction,
        pendingReasons,
        pendingSince: t.pendingSince,
        productName: t.policy.productName,
        schemeName: schemeNameByPolicyId.get(t.policyId) ?? '',
        staffNumber: t.policy.staffNumber,
        personName,
        idNumber,
        phone,
        relationship,
        exportEligible,
        missingFields,
      };
    });
  }

  async getErrors(page?: number, pageSize?: number) {
    const size = normalizePageSize(pageSize, LCT_ERRORS_PAGE_SIZE, 100);
    let pageNum = normalizePage(page);
    const where: Prisma.LctMemberSyncTargetWhereInput = {
      AND: [{ errorCode: { not: null } }, { NOT: { errorCode: 'MISSING_SPOUSE_ID' } }],
      customer: { isTestUser: false },
    };
    const total = await this.prisma.lctMemberSyncTarget.count({ where });
    const meta = paginationMeta(total, pageNum, size);
    pageNum = meta.page;
    const items = await this.prisma.lctMemberSyncTarget.findMany({
      where,
      include: {
        policy: { select: { productName: true, policyNumber: true, status: true } },
      },
      orderBy: { updatedAt: 'desc' },
      skip: (pageNum - 1) * size,
      take: size,
    });
    return { items, pagination: meta };
  }

  async listBatches(page?: number, pageSize?: number) {
    const size = normalizePageSize(pageSize, LCT_HISTORY_PAGE_SIZE, 100);
    let pageNum = normalizePage(page);
    const total = await this.prisma.lctExportBatch.count();
    const meta = paginationMeta(total, pageNum, size);
    pageNum = meta.page;
    const items = await this.prisma.lctExportBatch.findMany({
      orderBy: { exportedAt: 'desc' },
      skip: (pageNum - 1) * size,
      take: size,
      select: {
        id: true,
        status: true,
        exportedBy: true,
        exportedAt: true,
        filename: true,
        rowCount: true,
        sentAt: true,
        sentBy: true,
        cancelledAt: true,
        cancelledBy: true,
        subject: true,
        lastSendError: true,
      },
    });
    return { items, pagination: meta };
  }

  async getBatch(batchId: string) {
    const batch = await this.prisma.lctExportBatch.findUnique({
      where: { id: batchId },
      include: { rows: { orderBy: { createdAt: 'asc' } } },
    });
    if (!batch) throw new NotFoundException('Export batch not found');
    return batch;
  }

  async createBatch(syncTargetIds: string[], exportedBy: string, correlationId: string) {
    if (!syncTargetIds.length) {
      throw ValidationException.forField('syncTargetIds', 'Select at least one member');
    }

    const existingExported = await this.prisma.lctExportBatch.findFirst({
      where: { status: LctExportBatchStatus.EXPORTED },
    });
    if (existingExported) {
      throw ValidationException.withMultipleErrors(
        {
          batch: `An EXPORTED batch already exists (${existingExported.id}). Send or cancel it before creating another.`,
        },
        ErrorCodes.RESOURCE_CONFLICT
      );
    }

    const targets = await this.prisma.lctMemberSyncTarget.findMany({
      where: {
        id: { in: syncTargetIds },
        pendingAction: { not: null },
        openBatchId: null,
        OR: [{ errorCode: null }, { errorCode: 'MISSING_SPOUSE_ID' }],
      },
    });

    if (targets.length !== syncTargetIds.length) {
      throw ValidationException.forField(
        'syncTargetIds',
        'One or more selected targets are not pending, have errors, or are already in an open batch'
      );
    }

    const intentsWithTargets = sortLctExportIntents(await this.buildIntents(targets));
    const incomplete = intentsWithTargets.filter((x) => x.incomplete);
    if (incomplete.length > 0) {
      throw ValidationException.withMultipleErrors({
        syncTargetIds: `${incomplete.length} selected member(s) have missing required information and cannot be exported`,
      });
    }
    const intents = intentsWithTargets.map((x) => x.intent);
    const { csv, rows, rowCount } = buildLctCsv(intents);
    const batchId = randomUUID();
    const exportedAt = new Date();
    const filename = `lct_export_${exportedAt.toISOString().replace(/[:.]/g, '-')}.csv`;
    const storagePath = this.storage.buildStoragePath(batchId, filename);
    const storageBucket = this.storage.getBucketName();

    await this.storage.upload(storagePath, Buffer.from(csv, 'utf8'));

    const batch = await this.prisma.$transaction(async (tx) => {
      const created = await tx.lctExportBatch.create({
        data: {
          id: batchId,
          status: LctExportBatchStatus.EXPORTED,
          exportedBy,
          exportedAt,
          filename,
          storageBucket,
          storagePath,
          rowCount,
        },
      });

      await tx.lctExportBatchRow.createMany({
        data: intentsWithTargets.map((item, idx) => ({
          batchId,
          syncTargetId: item.targetId,
          memberNumber: item.intent.memberNumber,
          action: item.intent.action,
          reasons: item.intent.reasons,
          csvSnapshot: rows[idx] as unknown as Prisma.InputJsonValue,
        })),
      });

      await this.sync.setOpenBatch(
        targets.map((t) => t.id),
        batchId,
        tx
      );

      return created;
    });

    this.logger.log(
      `[${correlationId}] Created LCT export batch ${batchId} with ${rowCount} rows`
    );
    return batch;
  }

  async sendBatch(
    batchId: string,
    user: { id: string; email?: string | null },
    body: {
      toEmails?: string[];
      ccEmails?: string[];
      bccEmails?: string[];
      bodyHtml?: string;
      bodyText?: string;
    },
    correlationId: string
  ) {
    const batch = await this.prisma.lctExportBatch.findUnique({
      where: { id: batchId },
      include: { rows: true },
    });
    if (!batch) throw new NotFoundException('Export batch not found');
    if (batch.status !== LctExportBatchStatus.EXPORTED) {
      throw ValidationException.forField('status', 'Only EXPORTED batches can be sent');
    }

    const template = await this.prisma.messagingTemplate.findFirst({
      where: {
        templateKey: LCT_TEMPLATE_KEY,
        channel: 'EMAIL',
        language: 'en',
        isActive: true,
      },
    });
    if (!template) {
      throw ValidationException.forField('template', 'lct_customer_export EMAIL template not found or inactive');
    }

    const recipientConfig = await this.prisma.messagingEmailRecipientConfig.findUnique({
      where: { templateKey: LCT_TEMPLATE_KEY },
    });

    const toEmails = normalizeEmailList(
      body.toEmails ?? recipientConfig?.toEmails ?? []
    );
    let ccEmails = normalizeEmailList(
      body.ccEmails ?? recipientConfig?.ccEmails ?? []
    );
    const bccEmails = normalizeEmailList(
      body.bccEmails ?? recipientConfig?.bccEmails ?? []
    );

    // Merge logged-in user into CC
    if (user.email) {
      ccEmails = normalizeEmailList([...ccEmails, user.email]);
    }

    if (!toEmails.length) {
      throw ValidationException.forField('toEmails', 'At least one To recipient is required');
    }

    const exportedAtIso = batch.exportedAt.toISOString();
    const replacePlaceholders = (text: string) =>
      text
        .replace(/\{row_count\}/g, String(batch.rowCount))
        .replace(/\{exported_at\}/g, exportedAtIso);

    const bodyHtml = replacePlaceholders(body.bodyHtml ?? template.body);
    const bodyText = replacePlaceholders(
      body.bodyText ?? template.textBody ?? template.body.replace(/<[^>]+>/g, '')
    );
    const subject = buildLctExportSubject(new Date());

    const fileBuffer = await this.storage.download(batch.storagePath);

    try {
      const result = await this.smtp.sendEmail({
        to: toEmails.join(', '),
        cc: ccEmails.length ? ccEmails.join(', ') : undefined,
        bcc: bccEmails.length ? bccEmails.join(', ') : undefined,
        subject,
        htmlBody: bodyHtml,
        textBody: bodyText,
        attachments: [
          {
            filename: batch.filename,
            content: fileBuffer,
            contentType: 'text/csv',
          },
        ],
      });

      const actionByTarget = new Map<string, LctPendingAction>();
      const targetIds: string[] = [];
      for (const row of batch.rows) {
        if (row.syncTargetId) {
          targetIds.push(row.syncTargetId);
          actionByTarget.set(row.syncTargetId, row.action);
        }
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.lctExportBatch.update({
          where: { id: batchId },
          data: {
            status: LctExportBatchStatus.SENT,
            sentAt: new Date(),
            sentBy: user.id,
            smtpMessageId: result.messageId,
            toEmails,
            ccEmails,
            bccEmails,
            subject,
            bodyHtml,
            bodyText,
            lastSendError: null,
          },
        });
        await this.sync.markTargetsSent(targetIds, actionByTarget, correlationId, tx);
      });

      this.logger.log(`[${correlationId}] Sent LCT batch ${batchId} messageId=${result.messageId}`);
      return this.getBatch(batchId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'SMTP send failed';
      await this.prisma.lctExportBatch.update({
        where: { id: batchId },
        data: { lastSendError: message },
      });
      throw error;
    }
  }

  async cancelBatch(batchId: string, cancelledBy: string, correlationId: string) {
    const batch = await this.prisma.lctExportBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new NotFoundException('Export batch not found');
    if (batch.status !== LctExportBatchStatus.EXPORTED) {
      throw ValidationException.forField('status', 'Only EXPORTED batches can be cancelled');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.lctExportBatch.update({
        where: { id: batchId },
        data: {
          status: LctExportBatchStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelledBy,
        },
      });
      await this.sync.clearOpenBatch(batchId, tx);
    });

    this.logger.log(`[${correlationId}] Cancelled LCT batch ${batchId}`);
    return this.getBatch(batchId);
  }

  async downloadBatch(batchId: string): Promise<{ filename: string; buffer: Buffer }> {
    const batch = await this.prisma.lctExportBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new NotFoundException('Export batch not found');
    const buffer = await this.storage.download(batch.storagePath);
    return { filename: batch.filename, buffer };
  }

  async getRecipientConfig(templateKey: string) {
    const config = await this.prisma.messagingEmailRecipientConfig.findUnique({
      where: { templateKey },
    });
    if (!config) throw new NotFoundException('Recipient config not found');
    return config;
  }

  async updateRecipientConfig(
    templateKey: string,
    data: { toEmails?: string[]; ccEmails?: string[]; bccEmails?: string[] },
    updatedBy: string
  ) {
    const existing = await this.prisma.messagingEmailRecipientConfig.findUnique({
      where: { templateKey },
    });
    if (!existing) throw new NotFoundException('Recipient config not found');

    return this.prisma.messagingEmailRecipientConfig.update({
      where: { templateKey },
      data: {
        ...(data.toEmails !== undefined ? { toEmails: normalizeEmailList(data.toEmails) } : {}),
        ...(data.ccEmails !== undefined ? { ccEmails: normalizeEmailList(data.ccEmails) } : {}),
        ...(data.bccEmails !== undefined ? { bccEmails: normalizeEmailList(data.bccEmails) } : {}),
        updatedBy,
      },
    });
  }

  async updatePolicyStaffNumber(
    policyId: string,
    staffNumber: string | null,
    correlationId: string
  ) {
    const policy = await this.prisma.policy.findUnique({ where: { id: policyId } });
    if (!policy) throw new NotFoundException('Policy not found');

    const updated = await this.prisma.policy.update({
      where: { id: policyId },
      data: { staffNumber: staffNumber?.trim() ? staffNumber.trim() : null },
    });

    await this.sync.onStaffNumberChanged(policyId, correlationId);
    return updated;
  }

  private async buildIntents(
    targets: Array<{
      id: string;
      policyId: string;
      memberNumber: string;
      subjectType: LctSubjectType;
      customerId: string;
      dependantId: string | null;
      pendingAction: LctPendingAction | null;
      pendingReasons: string[];
    }>
  ): Promise<Array<{ targetId: string; intent: LctMemberSyncIntent; incomplete: boolean }>> {
    const intents: Array<{ targetId: string; intent: LctMemberSyncIntent; incomplete: boolean }> = [];

    const policyIds = [...new Set(targets.map((t) => t.policyId))];
    const policies = await this.prisma.policy.findMany({
      where: { id: { in: policyIds } },
      select: {
        id: true,
        staffNumber: true,
        customerId: true,
        packageId: true,
        startDate: true,
        endDate: true,
        package: { select: { name: true } },
        packagePlan: { select: { name: true } },
      },
    });
    const policyMap = new Map(policies.map((p) => [p.id, p]));
    const schemeNameByPolicyId = await this.resolveSchemeNamesByPolicy(
      policies.map((p) => ({
        policyId: p.id,
        customerId: p.customerId,
        packageId: p.packageId,
      }))
    );

    for (const target of targets) {
      if (!target.pendingAction) continue;

      const policy = policyMap.get(target.policyId);
      const customer = await this.prisma.customer.findUnique({
        where: { id: target.customerId },
      });
      if (!policy || !customer) continue;

      const principalMember = await this.prisma.policyMemberPrincipal.findFirst({
        where: { policyId: target.policyId },
      });
      const principalMemberNumber = principalMember?.memberNumber ?? '';
      const employeeName = [customer.firstName, customer.middleName, customer.lastName]
        .filter(Boolean)
        .join(' ');
      const schemeName = schemeNameByPolicyId.get(target.policyId) ?? '';
      const policyStartDate = formatLctDob(policy.startDate);
      const policyEndDate = formatLctDob(policy.endDate);
      const productName = policy.package?.name ?? '';
      const planName = toTitleCase(policy.packagePlan?.name);
      const principalPhone = formatLctPhone(customer.phoneNumber);

      if (target.subjectType === LctSubjectType.PRINCIPAL) {
        intents.push({
          targetId: target.id,
          incomplete: false,
          intent: {
            memberNumber: target.memberNumber,
            action: target.pendingAction,
            policyId: target.policyId,
            customerId: target.customerId,
            dependantId: null,
            subjectType: 'PRINCIPAL',
            reasons: target.pendingReasons,
            employeeName,
            staffNumber: policy.staffNumber ?? '',
            memberName: employeeName,
            gender: formatLctGender(customer.gender),
            dateOfBirth: formatLctDob(customer.dateOfBirth),
            relationship: 'PRINCIPAL',
            email: customer.email ?? '',
            phoneNumber: principalPhone,
            idNumber: formatLctIdNumber(customer.idNumber),
            principalMemberNumber: principalMemberNumber || target.memberNumber,
            schemeName,
            policyStartDate,
            policyEndDate,
            productName,
            planName,
          },
        });
        continue;
      }

      const dependant = target.dependantId
        ? await this.prisma.dependant.findUnique({ where: { id: target.dependantId } })
        : null;
      if (!dependant) continue;

      const relationship =
        dependant.relationship === DependantRelationship.SPOUSE
          ? 'SPOUSE'
          : dependant.relationship === DependantRelationship.CHILD
            ? 'CHILD'
            : dependant.relationship;

      const phoneNumber =
        relationship === 'SPOUSE'
          ? formatLctPhone(dependant.phoneNumber) || principalPhone
          : principalPhone;

      const incomplete = !isLctDependantExportEligible(dependant.relationship, dependant);

      intents.push({
        targetId: target.id,
        incomplete,
        intent: {
          memberNumber: target.memberNumber,
          action: target.pendingAction,
          policyId: target.policyId,
          customerId: target.customerId,
          dependantId: dependant.id,
          subjectType: 'DEPENDANT',
          reasons: target.pendingReasons,
          employeeName,
          staffNumber: policy.staffNumber ?? '',
          memberName: [dependant.firstName, dependant.middleName, dependant.lastName]
            .filter(Boolean)
            .join(' '),
          gender: formatLctGender(dependant.gender),
          dateOfBirth: formatLctDob(dependant.dateOfBirth),
          relationship,
          email: dependant.email ?? '',
          phoneNumber,
          idNumber: formatLctIdNumber(dependant.idNumber),
          principalMemberNumber,
          schemeName,
          policyStartDate,
          policyEndDate,
          productName,
          planName,
        },
      });
    }

    return intents;
  }

  /**
   * Resolve scheme name per policy via PackageSchemeCustomer for that customer + package.
   * Same approach as customer product / member-card listing.
   */
  private async resolveSchemeNamesByPolicy(
    policies: Array<{ policyId: string; customerId: string; packageId: number }>
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (!policies.length) return result;

    const uniqueKeys = new Map<string, { customerId: string; packageId: number; policyIds: string[] }>();
    for (const p of policies) {
      const key = `${p.customerId}:${p.packageId}`;
      const existing = uniqueKeys.get(key);
      if (existing) {
        existing.policyIds.push(p.policyId);
      } else {
        uniqueKeys.set(key, {
          customerId: p.customerId,
          packageId: p.packageId,
          policyIds: [p.policyId],
        });
      }
    }

    await Promise.all(
      Array.from(uniqueKeys.values()).map(async (entry) => {
        const schemeCustomer = await this.prisma.packageSchemeCustomer.findFirst({
          where: {
            customerId: entry.customerId,
            packageScheme: { packageId: entry.packageId },
          },
          include: {
            packageScheme: {
              include: { scheme: { select: { schemeName: true } } },
            },
          },
        });
        const schemeName = schemeCustomer?.packageScheme?.scheme?.schemeName ?? '';
        for (const policyId of entry.policyIds) {
          result.set(policyId, schemeName);
        }
      })
    );

    return result;
  }
}
