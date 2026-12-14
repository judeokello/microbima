import { Injectable } from '@nestjs/common';

/**
 * In-process signal so enqueue/resend/campaign dispatch can wake the outbox worker
 * immediately, instead of waiting for the safety-net poll.
 *
 * Coalesces bursts: many notifies before the worker runs still produce one wake.
 */
@Injectable()
export class MessagingOutboxWakeService {
  private handler: (() => void) | null = null;

  register(handler: () => void): void {
    this.handler = handler;
  }

  unregister(): void {
    this.handler = null;
  }

  /** Call after inserting one or more PENDING messaging_deliveries. */
  notifyWorkAvailable(): void {
    this.handler?.();
  }
}
