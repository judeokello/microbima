import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigurationService } from '../../config/configuration.service';
import { SystemSettingsService } from './settings/system-settings.service';
import { MessagingOutboxRepository } from './messaging-outbox.repository';
import { MessagingOutboxWakeService } from './messaging-outbox-wake.service';
import { TemplateResolverService } from './rendering/template-resolver.service';
import { PlaceholderRendererService } from './rendering/placeholder-renderer.service';
import { AfricasTalkingSmsService } from './providers/sms-africas-talking.service';
import { SmtpEmailService } from './providers/email-smtp.service';
import { AttachmentGeneratorService } from './attachments/attachment-generator.service';
import { MessagingAttachmentService } from './attachments/attachment.service';
import { MessagingAttachmentTemplatesService } from './messaging-attachment-templates.service';
import * as Sentry from '@sentry/nestjs';
import { MessagingAttachmentTemplateType, Prisma } from '@prisma/client';
import { applyNonProdMessagingPrefix } from './non-prod-messaging.util';
import { normalizePhoneNumber } from '../../utils/phone-number.util';

/** Claimed delivery shape (includes optional dynamicAttachmentSpecs). */
type ClaimedDelivery = Awaited<ReturnType<MessagingOutboxRepository['claimEligibleDeliveries']>>[number];

/**
 * Rare safety-net poll when the queue looks idle.
 * Not 5s: wake-on-enqueue covers the hot path; this only catches retries,
 * delayed nextAttemptAt, and missed wakes (e.g. other pods / crashes).
 */
export const MESSAGING_OUTBOX_SAFETY_NET_POLL_MS = 60_000;
/** How often to recover orphaned PROCESSING rows. */
const STALE_RESET_INTERVAL_MS = 5 * 60_000;
/** Brief re-check after a drain that looked empty (race with concurrent enqueue). */
const DRAIN_SETTLE_MS = 250;
/**
 * If the safety net finds due rows created this recently, wake likely failed —
 * emit warn + Sentry so silent 60s latency is visible.
 */
const WAKE_MISS_RECENT_MS = 50_000;

type TickReason = 'wake' | 'safety-net' | 'drain';

@Injectable()
export class MessagingWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MessagingWorker.name);
  private isProcessing = false;
  private destroyed = false;
  private timer: NodeJS.Timeout | null = null;
  private wakeRequested = false;
  private lastStaleResetAtMs = 0;
  /** Why the upcoming / current tick was scheduled. */
  private tickReason: TickReason = 'safety-net';

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigurationService,
    private readonly systemSettings: SystemSettingsService,
    private readonly outbox: MessagingOutboxRepository,
    private readonly wake: MessagingOutboxWakeService,
    private readonly templateResolver: TemplateResolverService,
    private readonly placeholderRenderer: PlaceholderRendererService,
    private readonly smsProvider: AfricasTalkingSmsService,
    private readonly emailProvider: SmtpEmailService,
    private readonly attachmentGenerator: AttachmentGeneratorService,
    private readonly attachmentService: MessagingAttachmentService,
    private readonly attachmentTemplates: MessagingAttachmentTemplatesService,
  ) {}

  onModuleInit() {
    this.wake.register(() => this.onWake());
    // Safety net starts after one interval; enqueue wake covers anything before that.
    this.schedule(MESSAGING_OUTBOX_SAFETY_NET_POLL_MS, 'safety-net');
  }

  onModuleDestroy() {
    this.destroyed = true;
    this.wake.unregister();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private onWake() {
    if (this.destroyed) return;
    this.wakeRequested = true;
    // Run ASAP (coalesce: if already processing, tickOnce will loop while wakeRequested).
    this.schedule(0, 'wake');
  }

  private schedule(delayMs: number, reason: TickReason) {
    if (this.destroyed) return;
    this.tickReason = reason;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.runLoop();
    }, Math.max(0, delayMs));
  }

  private async runLoop() {
    try {
      await this.tickOnce();
    } catch (error) {
      this.logger.error(
        `Messaging worker tick failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
      this.schedule(MESSAGING_OUTBOX_SAFETY_NET_POLL_MS, 'safety-net');
    }
  }

  /**
   * One pass: optional stale recovery, cheap EXISTS, claim+send if needed.
   * Reschedules either immediately (more work / wake), after a short settle, or safety-net.
   */
  private async tickOnce(): Promise<void> {
    if (this.isProcessing) {
      return;
    }

    this.isProcessing = true;
    let nextDelayMs = MESSAGING_OUTBOX_SAFETY_NET_POLL_MS;
    let nextReason: TickReason = 'safety-net';
    const reasonForThisTick = this.tickReason;

    try {
      this.wakeRequested = false;

      const now = Date.now();
      if (now - this.lastStaleResetAtMs >= STALE_RESET_INTERVAL_MS) {
        await this.outbox.resetStaleProcessingDeliveries();
        this.lastStaleResetAtMs = now;
      }

      const settings = await this.systemSettings.getSnapshot();
      const hasWork = await this.outbox.hasEligibleDeliveries();

      if (!hasWork) {
        this.logger.debug('Outbox empty; next safety-net poll in 60s (unless woken)');
        nextDelayMs = MESSAGING_OUTBOX_SAFETY_NET_POLL_MS;
        nextReason = 'safety-net';
        return;
      }

      // Visibility: safety-net should almost never see brand-new PENDING rows.
      if (reasonForThisTick === 'safety-net') {
        await this.reportPossibleWakeMiss();
      }

      const deliveries = await this.outbox.claimEligibleDeliveries(settings.workerBatchSize);
      if (deliveries.length === 0) {
        nextDelayMs = DRAIN_SETTLE_MS;
        nextReason = 'drain';
        return;
      }

      this.logger.log(
        `Processing ${deliveries.length} claimed deliveries (tickReason=${reasonForThisTick})`,
      );

      for (const delivery of deliveries) {
        try {
          await this.processDelivery(delivery);
        } catch (error) {
          this.logger.error(
            `Error processing delivery ${delivery.id}: ${error instanceof Error ? error.message : 'Unknown error'}`,
            error instanceof Error ? error.stack : undefined,
          );
        }
      }

      // Full batch ⇒ likely more work; otherwise brief settle then safety net if still empty.
      if (deliveries.length >= settings.workerBatchSize) {
        nextDelayMs = 0;
        nextReason = 'drain';
      } else {
        nextDelayMs = DRAIN_SETTLE_MS;
        nextReason = 'drain';
      }
    } finally {
      this.isProcessing = false;
      // Wake during this pass: run again immediately.
      if (this.wakeRequested) {
        nextDelayMs = 0;
        nextReason = 'wake';
      }
      this.schedule(nextDelayMs, nextReason);
    }
  }

  /** Warn when the 60s backup poll finds work that enqueue should have woken. */
  private async reportPossibleWakeMiss(): Promise<void> {
    try {
      const since = new Date(Date.now() - WAKE_MISS_RECENT_MS);
      const recentDue = await this.outbox.countDueDeliveriesCreatedSince(since);
      if (recentDue <= 0) {
        // Likely legitimate: retries whose nextAttemptAt just became due.
        this.logger.log(
          `Safety-net poll found due outbox work (no recent creates in last ${WAKE_MISS_RECENT_MS}ms; likely retry/schedule)`,
        );
        return;
      }

      const message =
        `Messaging outbox wake may have been missed: safety-net found ${recentDue} due ` +
        `delivery(ies) created in the last ${WAKE_MISS_RECENT_MS}ms. Messages may lag ~60s until backup poll.`;
      this.logger.warn(message);
      Sentry.captureMessage(message, {
        level: 'warning',
        tags: {
          service: 'MessagingWorker',
          operation: 'safetyNetWakeMiss',
        },
        extra: { recentDue, wakeMissRecentMs: WAKE_MISS_RECENT_MS },
      });
    } catch (error) {
      this.logger.warn(
        `Failed wake-miss check: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  private async processDelivery(delivery: ClaimedDelivery) {
    const _correlationId = `worker-${Date.now()}`;

    try {
      if (delivery.status === 'CANCELLED') {
        this.logger.debug(`Skipping CANCELLED delivery ${delivery.id}`);
        return;
      }

      // 1. Generate dynamic attachments first (EMAIL only)
      const specs = delivery.dynamicAttachmentSpecs as Array<{ attachmentTemplateId: string; params: Record<string, string> }> | null | undefined;
      if (delivery.channel === 'EMAIL' && Array.isArray(specs) && specs.length > 0) {
        await this.generateAndAttachDynamicAttachments(delivery.id, specs);
        // Reload delivery to get updated state (and any new attachments)
        const updated = await this.prisma.messagingDelivery.findUnique({
          where: { id: delivery.id },
          include: { attachments: true },
        });
        if (updated) {
          (delivery).attachments = updated.attachments;
          (delivery).dynamicAttachmentSpecs = null;
        }
      }

      // 2. Render template + placeholders if not already rendered (e.g. initial enqueue vs resend)
      const needsRendering = !delivery.renderedBody || delivery.renderedBody.trim() === '';

      if (needsRendering) {
        const settings = await this.systemSettings.getSnapshot();
        const defaultLanguage = settings.defaultMessagingLanguage ?? 'en';
        const requestedLanguage = delivery.requestedLanguage ?? defaultLanguage;

        const { template, usedLanguage } = await this.templateResolver.resolveTemplate({
          templateKey: delivery.templateKey,
          channel: delivery.channel,
          requestedLanguage,
          defaultLanguage,
        });

        // Build placeholder values from delivery context (customer; policy can be added later)
        const placeholderValues: Record<string, string> = {};
        if (delivery.customer) {
          placeholderValues['first_name'] = delivery.customer.firstName ?? '';
          placeholderValues['last_name'] = delivery.customer.lastName ?? '';
          placeholderValues['email'] = delivery.customer.email ?? '';
        }
        const extra = delivery.enqueuePlaceholderContext as Record<string, unknown> | null | undefined;
        if (extra && typeof extra === 'object') {
          for (const [k, v] of Object.entries(extra)) {
            placeholderValues[k] = v === undefined || v === null ? '' : String(v);
          }
        }

        const { rendered: renderedBodyRaw } = this.placeholderRenderer.render(template.body, placeholderValues);
        let renderedSubjectRaw: string | null = null;
        let renderedTextBody: string | null = null;
        if (template.subject) {
          const subj = this.placeholderRenderer.render(template.subject, placeholderValues);
          renderedSubjectRaw = subj.rendered;
        }
        if (template.textBody) {
          const text = this.placeholderRenderer.render(template.textBody, placeholderValues);
          renderedTextBody = text.rendered;
        }

        const { renderedBody, renderedSubject } = applyNonProdMessagingPrefix({
          nodeEnv: process.env.NODE_ENV,
          customerPhone: delivery.customer?.phoneNumber,
          channel: delivery.channel,
          renderedBody: renderedBodyRaw,
          renderedSubject: renderedSubjectRaw,
        });

        await this.outbox.updateDeliveryStatus(delivery.id, {
          renderedBody,
          renderedSubject: renderedSubject ?? undefined,
          renderedTextBody: renderedTextBody ?? undefined,
          usedLanguage,
        });
        (delivery).renderedBody = renderedBody;
        (delivery).renderedSubject = renderedSubject;
        (delivery).renderedTextBody = renderedTextBody;
        (delivery).usedLanguage = usedLanguage;
      }

      // 3. Send via provider
      if (delivery.channel === 'SMS') {
        if (!delivery.recipientPhone) {
          const lastError = 'No recipient phone number';
          await this.outbox.updateDeliveryStatus(delivery.id, { status: 'FAILED', lastError });
          Sentry.captureMessage(`Messaging delivery failed: ${lastError}`, {
            level: 'warning',
            tags: { service: 'MessagingWorker', deliveryId: delivery.id, channel: 'SMS', reason: 'no_recipient' },
          });
          return;
        }

        // Persist national (07…); Africas Talking expects international (254…).
        let smsTo = delivery.recipientPhone;
        try {
          smsTo = normalizePhoneNumber(delivery.recipientPhone);
        } catch {
          // keep stored value if already provider-acceptable
        }

        const result = await this.smsProvider.sendSms({
          to: smsTo,
          message: delivery.renderedBody,
        });

        await this.outbox.updateDeliveryStatus(delivery.id, {
          status: 'SENT',
          providerMessageId: result.messageId,
          attemptCount: { increment: 1 },
          lastError: null,
          handedOffAt: new Date(),
        });
      } else if (delivery.channel === 'EMAIL') {
        if (!delivery.recipientEmail) {
          const lastError = 'No recipient email';
          await this.outbox.updateDeliveryStatus(delivery.id, { status: 'FAILED', lastError });
          Sentry.captureMessage(`Messaging delivery failed: ${lastError}`, {
            level: 'warning',
            tags: { service: 'MessagingWorker', deliveryId: delivery.id, channel: 'EMAIL', reason: 'no_recipient' },
          });
          return;
        }

        const attachments = (delivery).attachments ?? [];
        const emailAttachments = attachments
          .filter((a) => !a.deletedAt)
          .map(async (a) => {
            const { buffer, contentType } = await this.attachmentService.getAttachment(a.storagePath);
            return { filename: a.fileName, content: buffer, contentType };
          });
        const resolvedAttachments = await Promise.all(emailAttachments);

        await this.emailProvider.sendEmail({
          to: delivery.recipientEmail,
          subject: (delivery.renderedSubject as string) ?? 'Message from MicroBima',
          htmlBody: delivery.renderedBody,
          textBody: delivery.renderedTextBody ?? undefined,
          attachments: resolvedAttachments.length > 0 ? resolvedAttachments : undefined,
        });

        await this.outbox.updateDeliveryStatus(delivery.id, {
          status: 'SENT',
          attemptCount: { increment: 1 },
          lastError: null,
          handedOffAt: new Date(),
        });
      }

      this.logger.log(`Delivery ${delivery.id} sent successfully (channel=${delivery.channel})`);
    } catch (error) {
      this.logger.error(
        `Failed to process delivery ${delivery.id}: ${error instanceof Error ? error.message : 'Unknown error'}`
      );

      // Report to Sentry with enhanced tagging for AT failures
      const sentryTags: Record<string, string | number> = {
        service: 'MessagingWorker',
        operation: 'processDelivery',
        deliveryId: delivery.id,
        channel: delivery.channel,
      };

      // Add AT-specific tags if available (statusCode 406 = UserInBlacklist, 403 = InvalidPhoneNumber, etc.)
      if (error && typeof error === 'object') {
        const err = error as Error & { atStatusCode?: number; atStatus?: string };
        if (err.atStatusCode !== undefined) {
          sentryTags.atStatusCode = err.atStatusCode;
        }
        if (err.atStatus) {
          sentryTags.atStatus = err.atStatus;
        }
      }

      Sentry.captureException(error, { tags: sentryTags });

      // Mark as failed or retry
      await this.outbox.updateDeliveryStatus(delivery.id, {
        status: 'FAILED',
        lastError: error instanceof Error ? error.message : 'Unknown error',
        attemptCount: { increment: 1 },
      });
    }
  }

  /**
   * Generate PDFs from dynamic attachment specs, upload to storage, create MessagingAttachment records,
   * and clear dynamicAttachmentSpecs on the delivery.
   */
  private async generateAndAttachDynamicAttachments(
    deliveryId: string,
    specs: Array<{ attachmentTemplateId: string; params: Record<string, string> }>,
  ): Promise<void> {
    const settings = await this.systemSettings.getSnapshot();
    const retentionMonths = Math.max(0, settings.messagingAttachmentRetentionMonths);
    const bucket = this.config.messaging.supabaseMessagingAttachmentsBucket;
    const now = new Date();
    const expiresAt = this.attachmentService.getExpiresAt(now, retentionMonths);

    for (const spec of specs) {
      const template = await this.attachmentTemplates.getById(spec.attachmentTemplateId);
      if (!template) {
        this.logger.warn(`Attachment template ${spec.attachmentTemplateId} not found, skipping`);
        continue;
      }

      try {
        let generated: { buffer: Buffer; fileName: string; mimeType: string };
        if (template.attachmentType === MessagingAttachmentTemplateType.MEMBER_CARD) {
          const policyId = spec.params['policyId'];
          const memberIndex = parseInt(spec.params['memberIndex'] ?? '0', 10);
          if (!policyId) {
            this.logger.warn('MEMBER_CARD attachment missing policyId, skipping');
            continue;
          }
          generated = await this.attachmentGenerator.generateMemberCardPdf(policyId, memberIndex);
        } else {
          const placeholderValues: Record<string, string> = {};
          for (const [k, v] of Object.entries(spec.params)) placeholderValues[k] = String(v);
          generated = await this.attachmentGenerator.generateFromGenericHtml(
            template.templatePath,
            placeholderValues,
            template.name + '.pdf',
          );
        }

        const attachmentId = crypto.randomUUID();
        const storagePath = await this.attachmentService.uploadAttachment(
          deliveryId,
          attachmentId,
          generated.fileName,
          generated.buffer,
        );

        await this.prisma.messagingAttachment.create({
          data: {
            id: attachmentId,
            deliveryId,
            fileName: generated.fileName,
            mimeType: generated.mimeType,
            storageBucket: bucket,
            storagePath,
            sizeBytes: generated.buffer.length,
            expiresAt,
          },
        });

        this.logger.log(`Generated and attached ${generated.fileName} for delivery ${deliveryId}`);
      } catch (err) {
        this.logger.error(
          `Failed to generate attachment for template ${template.id}: ${err instanceof Error ? err.message : 'Unknown error'}`,
          err instanceof Error ? err.stack : undefined,
        );
        Sentry.captureException(err, {
          tags: { service: 'MessagingWorker', operation: 'generateAndAttachDynamicAttachments', templateId: template.id },
        });
        throw err;
      }
    }

    await this.prisma.messagingDelivery.update({
      where: { id: deliveryId },
      data: { dynamicAttachmentSpecs: Prisma.JsonNull },
    });
  }
}

