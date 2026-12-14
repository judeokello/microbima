import * as Sentry from '@sentry/nestjs';
import {
  MessagingWorker,
  MESSAGING_OUTBOX_SAFETY_NET_POLL_MS,
} from '../messaging.worker';
import { MessagingOutboxWakeService } from '../messaging-outbox-wake.service';

jest.mock('@sentry/nestjs', () => ({
  captureMessage: jest.fn(),
}));

describe('MessagingWorker wake-on-enqueue (local POC)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function createWorker(options?: {
    hasWork?: boolean;
    recentDue?: number;
    claimed?: unknown[];
  }) {
    const wake = new MessagingOutboxWakeService();
    const outbox = {
      hasEligibleDeliveries: jest
        .fn()
        .mockResolvedValue(options?.hasWork ?? true),
      claimEligibleDeliveries: jest
        .fn()
        .mockResolvedValue(options?.claimed ?? []),
      resetStaleProcessingDeliveries: jest.fn().mockResolvedValue(undefined),
      countDueDeliveriesCreatedSince: jest
        .fn()
        .mockResolvedValue(options?.recentDue ?? 0),
    };
    const systemSettings = {
      getSnapshot: jest.fn().mockResolvedValue({ workerBatchSize: 50 }),
    };

    const worker = new MessagingWorker(
      {} as never,
      {} as never,
      systemSettings as never,
      outbox as never,
      wake,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    return { worker, wake, outbox };
  }

  it('does not poll before the 60s safety-net when idle', async () => {
    const { worker, outbox } = createWorker({ hasWork: false });
    worker.onModuleInit();

    await jest.advanceTimersByTimeAsync(MESSAGING_OUTBOX_SAFETY_NET_POLL_MS - 1_000);
    expect(outbox.hasEligibleDeliveries).not.toHaveBeenCalled();

    worker.onModuleDestroy();
  });

  it('runs immediately on notifyWorkAvailable without waiting for safety-net', async () => {
    const { worker, wake, outbox } = createWorker({
      hasWork: true,
      claimed: [],
    });
    worker.onModuleInit();

    // Still well under the safety-net window
    await jest.advanceTimersByTimeAsync(2_000);
    expect(outbox.hasEligibleDeliveries).not.toHaveBeenCalled();

    wake.notifyWorkAvailable();
    await jest.runOnlyPendingTimersAsync();

    expect(outbox.hasEligibleDeliveries).toHaveBeenCalled();
    // Wake path should not treat this as a wake-miss
    expect(outbox.countDueDeliveriesCreatedSince).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).not.toHaveBeenCalled();

    worker.onModuleDestroy();
  });

  it('reports Sentry when safety-net finds recently created due work', async () => {
    const { worker, outbox } = createWorker({
      hasWork: true,
      recentDue: 3,
      claimed: [],
    });
    worker.onModuleInit();

    await jest.advanceTimersByTimeAsync(MESSAGING_OUTBOX_SAFETY_NET_POLL_MS);
    await Promise.resolve();
    await Promise.resolve();

    expect(outbox.hasEligibleDeliveries).toHaveBeenCalled();
    expect(outbox.countDueDeliveriesCreatedSince).toHaveBeenCalled();
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining('wake may have been missed'),
      expect.objectContaining({
        level: 'warning',
        tags: expect.objectContaining({ operation: 'safetyNetWakeMiss' }),
      }),
    );

    worker.onModuleDestroy();
  });
});
