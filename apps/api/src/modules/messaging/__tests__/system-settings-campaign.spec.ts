import { SystemSettingsService } from '../settings/system-settings.service';

describe('SystemSettingsService campaign keys', () => {
  function makePrisma(rows: Array<{ key: string; value: unknown }>) {
    return {
      systemSettingsMeta: {
        findUnique: jest.fn().mockResolvedValue({
          id: 1,
          updatedAt: new Date('2026-01-01T00:00:00Z'),
        }),
        create: jest.fn(),
        update: jest.fn(),
        upsert: jest.fn(),
      },
      systemSetting: {
        findMany: jest.fn().mockResolvedValue(rows),
        create: jest.fn(),
      },
      $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    };
  }

  it('coerces campaign settings from JSON via assignFromJson + getSnapshot path', async () => {
    const prisma = makePrisma([
      { key: 'campaignConfirmThreshold', value: '25' },
      { key: 'campaignSmsDelaySeconds', value: 90 },
      { key: 'campaignEmailDelaySeconds', value: '240' },
      { key: 'campaignIdempotencyWindowMinutes', value: 15 },
    ]);

    const service = new SystemSettingsService(prisma as any);
    const snap = await service.getSnapshot();

    expect(snap.campaignConfirmThreshold).toBe(25);
    expect(snap.campaignSmsDelaySeconds).toBe(90);
    expect(snap.campaignEmailDelaySeconds).toBe(240);
    expect(snap.campaignIdempotencyWindowMinutes).toBe(15);
    expect(prisma.systemSettingsMeta.findUnique).toHaveBeenCalled();
    expect(prisma.systemSettingsMeta.upsert).not.toHaveBeenCalled();
  });

  it('falls back to defaults when campaign keys are missing', async () => {
    const prisma = makePrisma([]);

    const service = new SystemSettingsService(prisma as any);
    const snap = await service.getSnapshot();

    expect(snap.campaignConfirmThreshold).toBe(20);
    expect(snap.campaignSmsDelaySeconds).toBe(120);
    expect(snap.campaignEmailDelaySeconds).toBe(180);
    expect(snap.campaignIdempotencyWindowMinutes).toBe(10);
    expect(snap.systemSettingsCacheRefreshSeconds).toBe(120);
  });

  it('returns in-memory cache without hitting the DB within the refresh window', async () => {
    const prisma = makePrisma([{ key: 'campaignConfirmThreshold', value: 25 }]);
    const service = new SystemSettingsService(prisma as any);

    await service.getSnapshot();
    await service.getSnapshot();

    expect(prisma.systemSettingsMeta.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.systemSetting.findMany).toHaveBeenCalledTimes(1);
  });
});
