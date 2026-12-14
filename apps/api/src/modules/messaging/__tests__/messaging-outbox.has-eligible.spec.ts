import { MessagingOutboxRepository } from '../messaging-outbox.repository';

describe('MessagingOutboxRepository.hasEligibleDeliveries', () => {
  it('returns true when EXISTS is true', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ exists: true }]),
    };
    const repo = new MessagingOutboxRepository(prisma as never);
    await expect(repo.hasEligibleDeliveries()).resolves.toBe(true);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('returns false when EXISTS is false', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ exists: false }]),
    };
    const repo = new MessagingOutboxRepository(prisma as never);
    await expect(repo.hasEligibleDeliveries()).resolves.toBe(false);
  });
});

describe('MessagingOutboxRepository.countDueDeliveriesCreatedSince', () => {
  it('returns numeric count from raw query', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ count: BigInt(4) }]),
    };
    const repo = new MessagingOutboxRepository(prisma as never);
    await expect(
      repo.countDueDeliveriesCreatedSince(new Date('2026-12-14T00:00:00Z')),
    ).resolves.toBe(4);
  });
});
