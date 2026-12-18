/// <reference types="jest" />
import { MpesaPaymentsService } from '../mpesa-payments.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SupabaseService } from '../supabase.service';
import { PolicyService } from '../policy.service';
import { PolicyLifecycleService } from '../policy-lifecycle.service';
import { PaymentMessagingService } from '../../modules/messaging/payment-messaging.service';
import { MessagingService } from '../../modules/messaging/messaging.service';
import { SystemSettingsService } from '../../modules/messaging/settings/system-settings.service';
import { PolicyStatus } from '@prisma/client';

describe('MpesaPaymentsService statement match', () => {
  const prismaMock = {
    mpesaPaymentReportItem: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    policy: { findMany: jest.fn() },
    policyPayment: { findMany: jest.fn() },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };

  const paymentMessagingMock = {
    notifyMatchedPaymentSmsAsync: jest.fn(),
  };

  const policyLifecycleMock = {
    applyPaymentToPolicyLifecycle: jest.fn().mockResolvedValue({ action: 'none' }),
  };

  const service = new MpesaPaymentsService(
    prismaMock as unknown as PrismaService,
    {} as SupabaseService,
    { activatePolicy: jest.fn() } as unknown as PolicyService,
    paymentMessagingMock as unknown as PaymentMessagingService,
    policyLifecycleMock as unknown as PolicyLifecycleService,
    {} as MessagingService,
    {} as SystemSettingsService
  );

  beforeEach(() => {
    jest.clearAllMocks();
    policyLifecycleMock.applyPaymentToPolicyLifecycle.mockResolvedValue({ action: 'none' });
  });

  it('looks up policies only for accounts on the statement, not every policy', async () => {
    prismaMock.mpesaPaymentReportItem.findMany.mockResolvedValue([
      {
        id: 'item-1',
        transactionReference: 'TX1',
        paidIn: 500,
        completionTime: new Date('2026-12-01T10:00:00Z'),
        accountNumber: '12 345',
        isProcessed: false,
        isMapped: false,
      },
    ]);
    prismaMock.$queryRaw.mockResolvedValue([
      {
        id: 'policy-1',
        status: PolicyStatus.ACTIVE,
        paymentAcNumber: '12345',
      },
    ]);
    prismaMock.policyPayment.findMany.mockResolvedValue([]);
    prismaMock.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        policyPayment: {
          create: jest.fn().mockResolvedValue({ id: 99 }),
        },
        mpesaPaymentReportItem: { update: jest.fn(), updateMany: jest.fn() },
      })
    );

    const result = await service.processStatementItemsToPolicyPayments(['item-1'], 'corr');

    expect(prismaMock.policy.findMany).not.toHaveBeenCalled();
    expect(prismaMock.mpesaPaymentReportItem.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result.policyPaymentsCreated).toBe(1);
    expect(result.processingErrors).toBe(0);
    expect(result.noPolicyMatch).toBe(0);
  });

  it('skips the policy lookup when no statement row has an account number', async () => {
    prismaMock.mpesaPaymentReportItem.findMany.mockResolvedValue([
      {
        id: 'item-2',
        transactionReference: 'TX2',
        paidIn: 100,
        completionTime: new Date('2026-12-01T10:00:00Z'),
        accountNumber: '   ',
        isProcessed: false,
        isMapped: false,
      },
    ]);

    const result = await service.processStatementItemsToPolicyPayments(['item-2'], 'corr');

    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
    expect(prismaMock.policy.findMany).not.toHaveBeenCalled();
    expect(result.noAccountNumber).toBe(1);
  });

  it('counts a statement account with no matching policy as unmatched', async () => {
    prismaMock.mpesaPaymentReportItem.findMany.mockResolvedValue([
      {
        id: 'item-3',
        transactionReference: 'TX3',
        paidIn: 200,
        completionTime: new Date('2026-12-01T10:00:00Z'),
        accountNumber: '99999',
        isProcessed: false,
        isMapped: false,
      },
    ]);
    prismaMock.$queryRaw.mockResolvedValue([]);
    prismaMock.policyPayment.findMany.mockResolvedValue([]);

    const result = await service.processStatementItemsToPolicyPayments(['item-3'], 'corr');

    expect(prismaMock.policy.findMany).not.toHaveBeenCalled();
    expect(result.noPolicyMatch).toBe(1);
    expect(result.policyPaymentsCreated).toBe(0);
  });
});
