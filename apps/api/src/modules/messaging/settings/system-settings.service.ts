import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { MessagingSettingsSnapshot } from '../messaging.types';
import { Prisma } from '@prisma/client';

type SettingKey = keyof MessagingSettingsSnapshot;

const DEFAULT_SETTINGS: MessagingSettingsSnapshot = {
  defaultMessagingLanguage: 'en',
  smsMaxAttempts: 2,
  emailMaxAttempts: 5,
  baseRetryDelaySeconds: 30,
  maxRetryDelaySeconds: 3600,
  workerPollIntervalSeconds: 5,
  workerBatchSize: 50,
  workerMaxConcurrency: 10,
  systemSettingsCacheRefreshSeconds: 120,
  messagingAttachmentRetentionMonths: 3,
  messagingContentRetentionMonths: 84,
  defaultSystemCurrency: 'Kes',
  general_support_number: '0746907934',
  medical_support_number: '0113569606',
  campaignConfirmThreshold: 20,
  campaignSmsDelaySeconds: 120,
  campaignEmailDelaySeconds: 180,
  campaignIdempotencyWindowMinutes: 10,
  sessionIdleTimeoutMinutes: 20,
  sessionIdleWarningMinutes: 10,
};

@Injectable()
export class SystemSettingsService implements OnModuleInit {
  private readonly logger = new Logger(SystemSettingsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Returns a snapshot of messaging settings.
   *
   * Hot path: in-memory cache for systemSettingsCacheRefreshSeconds, then a
   * read-only meta.updatedAt check. Full settings reload only when meta changes.
   * Seeding runs at module init (and as a rare fallback), never on every read.
   */
  private cache: MessagingSettingsSnapshot | null = null;
  private lastMetaUpdatedAt: Date | null = null;
  private lastMetaCheckAtMs = 0;
  private seedPromise: Promise<void> | null = null;

  async onModuleInit() {
    try {
      await this.ensureSeedDefaults();
    } catch (error) {
      this.logger.warn(
        `Settings seed on init failed (will retry on demand): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      this.seedPromise = null;
    }
  }

  async getSnapshot(): Promise<MessagingSettingsSnapshot> {
    const now = Date.now();
    const refreshSeconds =
      this.cache?.systemSettingsCacheRefreshSeconds ??
      DEFAULT_SETTINGS.systemSettingsCacheRefreshSeconds;
    const refreshIntervalMs = Math.max(1, refreshSeconds) * 1000;

    if (this.cache && now - this.lastMetaCheckAtMs < refreshIntervalMs) {
      return this.cache;
    }

    let meta = await this.prisma.systemSettingsMeta.findUnique({
      where: { id: 1 },
      select: { updatedAt: true },
    });

    if (!meta) {
      await this.ensureSeedDefaults();
      meta = await this.prisma.systemSettingsMeta.findUnique({
        where: { id: 1 },
        select: { updatedAt: true },
      });
      if (!meta) {
        this.logger.error('system_settings_meta row missing after seed; using defaults');
        this.lastMetaCheckAtMs = now;
        this.cache = { ...DEFAULT_SETTINGS };
        this.lastMetaUpdatedAt = null;
        return this.cache;
      }
    }

    this.lastMetaCheckAtMs = now;

    if (
      this.cache &&
      this.lastMetaUpdatedAt &&
      meta.updatedAt.getTime() === this.lastMetaUpdatedAt.getTime()
    ) {
      return this.cache;
    }

    const rows = await this.prisma.systemSetting.findMany({
      select: { key: true, value: true },
    });

    const next: MessagingSettingsSnapshot = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      const key = row.key as SettingKey;
      if (!(key in next)) continue;

      const val = row.value as unknown;
      this.assignFromJson(next, key, val);
    }

    // Coerce numeric fields defensively.
    next.smsMaxAttempts = this.coerceInt(next.smsMaxAttempts, DEFAULT_SETTINGS.smsMaxAttempts);
    next.emailMaxAttempts = this.coerceInt(next.emailMaxAttempts, DEFAULT_SETTINGS.emailMaxAttempts);
    next.baseRetryDelaySeconds = this.coerceInt(next.baseRetryDelaySeconds, DEFAULT_SETTINGS.baseRetryDelaySeconds);
    next.maxRetryDelaySeconds = this.coerceInt(next.maxRetryDelaySeconds, DEFAULT_SETTINGS.maxRetryDelaySeconds);
    next.workerPollIntervalSeconds = this.coerceInt(next.workerPollIntervalSeconds, DEFAULT_SETTINGS.workerPollIntervalSeconds);
    next.workerBatchSize = this.coerceInt(next.workerBatchSize, DEFAULT_SETTINGS.workerBatchSize);
    next.workerMaxConcurrency = this.coerceInt(next.workerMaxConcurrency, DEFAULT_SETTINGS.workerMaxConcurrency);
    next.systemSettingsCacheRefreshSeconds = this.coerceInt(
      next.systemSettingsCacheRefreshSeconds,
      DEFAULT_SETTINGS.systemSettingsCacheRefreshSeconds,
    );
    next.messagingAttachmentRetentionMonths = this.coerceInt(
      next.messagingAttachmentRetentionMonths,
      DEFAULT_SETTINGS.messagingAttachmentRetentionMonths,
    );
    next.messagingContentRetentionMonths = this.coerceInt(
      next.messagingContentRetentionMonths,
      DEFAULT_SETTINGS.messagingContentRetentionMonths,
    );
    next.campaignConfirmThreshold = this.coerceInt(
      next.campaignConfirmThreshold,
      DEFAULT_SETTINGS.campaignConfirmThreshold,
    );
    next.campaignSmsDelaySeconds = this.coerceInt(
      next.campaignSmsDelaySeconds,
      DEFAULT_SETTINGS.campaignSmsDelaySeconds,
    );
    next.campaignEmailDelaySeconds = this.coerceInt(
      next.campaignEmailDelaySeconds,
      DEFAULT_SETTINGS.campaignEmailDelaySeconds,
    );
    next.campaignIdempotencyWindowMinutes = this.coerceInt(
      next.campaignIdempotencyWindowMinutes,
      DEFAULT_SETTINGS.campaignIdempotencyWindowMinutes,
    );
    next.sessionIdleTimeoutMinutes = this.coerceInt(
      next.sessionIdleTimeoutMinutes,
      DEFAULT_SETTINGS.sessionIdleTimeoutMinutes,
    );
    next.sessionIdleWarningMinutes = this.coerceInt(
      next.sessionIdleWarningMinutes,
      DEFAULT_SETTINGS.sessionIdleWarningMinutes,
    );

    this.cache = next;
    this.lastMetaUpdatedAt = meta.updatedAt;
    this.logger.debug(`Settings cache refreshed (metaUpdatedAt=${meta.updatedAt.toISOString()})`);
    return next;
  }

  async updateSettings(partial: Partial<MessagingSettingsSnapshot>, updatedBy?: string) {
    await this.ensureSeedDefaults();

    const entries = Object.entries(partial) as Array<[SettingKey, unknown]>;
    await this.prisma.$transaction(async (tx) => {
      for (const [key, value] of entries) {
        if (!(key in DEFAULT_SETTINGS)) continue;
        await tx.systemSetting.upsert({
          where: { key },
          create: { key, value: value as Prisma.InputJsonValue, updatedBy: updatedBy ?? null },
          update: { value: value as Prisma.InputJsonValue, updatedBy: updatedBy ?? null },
        });
      }
      // Touch meta marker so other instances refresh within the cache interval.
      await tx.systemSettingsMeta.update({
        where: { id: 1 },
        data: { updatedAt: new Date() },
      });
    });

    // Clear local cache so next read reloads.
    this.cache = null;
    this.lastMetaUpdatedAt = null;
    this.lastMetaCheckAtMs = 0;
  }

  async listSettings() {
    await this.ensureSeedDefaults();
    return this.prisma.systemSetting.findMany({ orderBy: { key: 'asc' } });
  }

  private async ensureSeedDefaults() {
    if (!this.seedPromise) {
      this.seedPromise = this.seedDefaultsOnce().catch((error) => {
        this.seedPromise = null;
        throw error;
      });
    }
    return this.seedPromise;
  }

  private async seedDefaultsOnce() {
    // Ensure meta exists without bumping updatedAt on every call.
    const meta = await this.prisma.systemSettingsMeta.findUnique({
      where: { id: 1 },
      select: { id: true },
    });
    if (!meta) {
      await this.prisma.systemSettingsMeta.create({
        data: { id: 1 },
      });
    }

    // Seed missing settings keys (idempotent)
    const existing = await this.prisma.systemSetting.findMany({
      select: { key: true },
    });
    const existingKeys = new Set(existing.map((r) => r.key));

    const creates = Object.entries(DEFAULT_SETTINGS)
      .filter(([k]) => !existingKeys.has(k))
      .map(([key, value]) =>
        this.prisma.systemSetting.create({
          data: { key, value: value as Prisma.InputJsonValue },
        }),
      );

    if (creates.length > 0) {
      await this.prisma.$transaction(creates);
      // Touch meta so other instances see seeded defaults.
      await this.prisma.systemSettingsMeta.update({
        where: { id: 1 },
        data: { updatedAt: new Date() },
      });
    }
  }

  private coerceInt(value: unknown, fallback: number): number {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
    if (typeof value === 'string' && value.trim() !== '') {
      const n = Number(value);
      if (Number.isFinite(n)) return Math.trunc(n);
    }
    return fallback;
  }

  private assignFromJson(target: MessagingSettingsSnapshot, key: SettingKey, val: unknown) {
    switch (key) {
      case 'defaultMessagingLanguage':
        if (typeof val === 'string' && val.trim() !== '') target.defaultMessagingLanguage = val;
        return;
      case 'smsMaxAttempts':
        target.smsMaxAttempts = this.coerceInt(val, DEFAULT_SETTINGS.smsMaxAttempts);
        return;
      case 'emailMaxAttempts':
        target.emailMaxAttempts = this.coerceInt(val, DEFAULT_SETTINGS.emailMaxAttempts);
        return;
      case 'baseRetryDelaySeconds':
        target.baseRetryDelaySeconds = this.coerceInt(val, DEFAULT_SETTINGS.baseRetryDelaySeconds);
        return;
      case 'maxRetryDelaySeconds':
        target.maxRetryDelaySeconds = this.coerceInt(val, DEFAULT_SETTINGS.maxRetryDelaySeconds);
        return;
      case 'workerPollIntervalSeconds':
        target.workerPollIntervalSeconds = this.coerceInt(val, DEFAULT_SETTINGS.workerPollIntervalSeconds);
        return;
      case 'workerBatchSize':
        target.workerBatchSize = this.coerceInt(val, DEFAULT_SETTINGS.workerBatchSize);
        return;
      case 'workerMaxConcurrency':
        target.workerMaxConcurrency = this.coerceInt(val, DEFAULT_SETTINGS.workerMaxConcurrency);
        return;
      case 'systemSettingsCacheRefreshSeconds':
        target.systemSettingsCacheRefreshSeconds = this.coerceInt(val, DEFAULT_SETTINGS.systemSettingsCacheRefreshSeconds);
        return;
      case 'messagingAttachmentRetentionMonths':
        target.messagingAttachmentRetentionMonths = this.coerceInt(val, DEFAULT_SETTINGS.messagingAttachmentRetentionMonths);
        return;
      case 'messagingContentRetentionMonths':
        target.messagingContentRetentionMonths = this.coerceInt(val, DEFAULT_SETTINGS.messagingContentRetentionMonths);
        return;
      case 'defaultSystemCurrency':
        if (typeof val === 'string' && val.trim() !== '') target.defaultSystemCurrency = val.trim();
        return;
      case 'general_support_number':
        if (typeof val === 'string' && val.trim() !== '') target.general_support_number = val.trim();
        else if (val != null) target.general_support_number = String(val).trim();
        return;
      case 'medical_support_number':
        if (typeof val === 'string' && val.trim() !== '') target.medical_support_number = val.trim();
        else if (val != null) target.medical_support_number = String(val).trim();
        return;
      case 'campaignConfirmThreshold':
        target.campaignConfirmThreshold = this.coerceInt(val, DEFAULT_SETTINGS.campaignConfirmThreshold);
        return;
      case 'campaignSmsDelaySeconds':
        target.campaignSmsDelaySeconds = this.coerceInt(val, DEFAULT_SETTINGS.campaignSmsDelaySeconds);
        return;
      case 'campaignEmailDelaySeconds':
        target.campaignEmailDelaySeconds = this.coerceInt(val, DEFAULT_SETTINGS.campaignEmailDelaySeconds);
        return;
      case 'campaignIdempotencyWindowMinutes':
        target.campaignIdempotencyWindowMinutes = this.coerceInt(
          val,
          DEFAULT_SETTINGS.campaignIdempotencyWindowMinutes,
        );
        return;
      case 'sessionIdleTimeoutMinutes':
        target.sessionIdleTimeoutMinutes = this.coerceInt(
          val,
          DEFAULT_SETTINGS.sessionIdleTimeoutMinutes,
        );
        return;
      case 'sessionIdleWarningMinutes':
        target.sessionIdleWarningMinutes = this.coerceInt(
          val,
          DEFAULT_SETTINGS.sessionIdleWarningMinutes,
        );
        return;
    }
  }

  /** Coerce JSON scalar (string or quoted JSON) from system_settings.value. */
  coerceStringSetting(val: unknown, fallback: string): string {
    if (typeof val === 'string' && val.trim() !== '') return val.trim();
    if (val != null && typeof val !== 'object') return String(val).trim();
    return fallback;
  }
}
