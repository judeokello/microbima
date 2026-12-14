import { MessagingOutboxWakeService } from '../messaging-outbox-wake.service';

describe('MessagingOutboxWakeService', () => {
  it('invokes the registered handler on notify', () => {
    const wake = new MessagingOutboxWakeService();
    const handler = jest.fn();
    wake.register(handler);
    wake.notifyWorkAvailable();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('does nothing after unregister', () => {
    const wake = new MessagingOutboxWakeService();
    const handler = jest.fn();
    wake.register(handler);
    wake.unregister();
    wake.notifyWorkAvailable();
    expect(handler).not.toHaveBeenCalled();
  });
});
