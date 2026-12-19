/// <reference types="jest" />
import { MpesaPaymentsService } from '../mpesa-payments.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SupabaseService } from '../supabase.service';
import { PolicyService } from '../policy.service';
import { PolicyLifecycleService } from '../policy-lifecycle.service';
import { PaymentMessagingService } from '../../modules/messaging/payment-messaging.service';
import { MessagingService } from '../../modules/messaging/messaging.service';
import { SystemSettingsService } from '../../modules/messaging/settings/system-settings.service';
import { MpesaStatementReasonType } from '@prisma/client';

const UPLOAD_DETAILS_ITEM_SELECT = {
  id: true,
  transactionReference: true,
  completionTime: true,
  initiationTime: true,
  paymentDetails: true,
  transactionStatus: true,
  paidIn: true,
  withdrawn: true,
  accountBalance: true,
  balanceConfirmed: true,
  reasonType: true,
  otherPartyInfo: true,
  linkedTransactionId: true,
  accountNumber: true,
  isProcessed: true,
  isMapped: true,
  createdAt: true,
  updatedAt: true,
};

describe('MpesaPaymentsService upload details', () => {
  const prismaMock = {
    mpesaPaymentReportUpload: {
      findUnique: jest.fn(),
    },
    mpesaPaymentReportItem: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
  };

  const service = new MpesaPaymentsService(
    prismaMock as unknown as PrismaService,
    {} as SupabaseService,
    { activatePolicy: jest.fn() } as unknown as PolicyService,
    {} as PaymentMessagingService,
    {} as PolicyLifecycleService,
    {} as MessagingService,
    {} as SystemSettingsService
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('selects only DTO item fields and omits messageBlob', async () => {
    const createdAt = new Date('2026-12-01T10:00:00Z');
    const updatedAt = new Date('2026-12-01T11:00:00Z');
    const completionTime = new Date('2026-12-01T09:00:00Z');
    const initiationTime = new Date('2026-12-01T08:50:00Z');

    prismaMock.mpesaPaymentReportUpload.findUnique.mockResolvedValue({
      id: 'upload-1',
      accountHolder: 'MicroBima',
      shortCode: '123456',
      account: 'Utility',
      timeFrom: new Date('2026-12-01T00:00:00Z'),
      timeTo: new Date('2026-12-01T23:59:59Z'),
      operator: 'op',
      reportDate: new Date('2026-12-01T00:00:00Z'),
      openingBalance: 100,
      closingBalance: 600,
      availableBalance: 600,
      totalPaidIn: 500,
      totalWithdrawn: 0,
      filePath: 'statements/upload-1.xlsx',
      createdBy: null,
      createdAt,
      updatedAt,
    });

    prismaMock.mpesaPaymentReportItem.findMany.mockResolvedValue([
      {
        id: 'item-1',
        transactionReference: 'TX1',
        completionTime,
        initiationTime,
        paymentDetails: 'Pay Bill',
        transactionStatus: 'Completed',
        paidIn: 500,
        withdrawn: 0,
        accountBalance: 600,
        balanceConfirmed: 'true',
        reasonType: MpesaStatementReasonType.Unmapped,
        otherPartyInfo: '254700000000',
        linkedTransactionId: 'LINK1',
        accountNumber: '12345',
        isProcessed: false,
        isMapped: false,
        createdAt,
        updatedAt,
      },
    ]);
    prismaMock.mpesaPaymentReportItem.count.mockResolvedValue(1);

    const result = await service.getUploadDetails('upload-1', 1, 20, 'corr');

    expect(prismaMock.mpesaPaymentReportItem.findMany).toHaveBeenCalledWith({
      where: { mpesaPaymentReportUploadId: 'upload-1' },
      skip: 0,
      take: 20,
      orderBy: { completionTime: 'desc' },
      select: UPLOAD_DETAILS_ITEM_SELECT,
    });
    expect(prismaMock.mpesaPaymentReportItem.findMany.mock.calls[0][0].select).not.toHaveProperty(
      'messageBlob'
    );

    expect(result.items).toEqual([
      {
        id: 'item-1',
        transactionReference: 'TX1',
        completionTime,
        initiationTime,
        paymentDetails: 'Pay Bill',
        transactionStatus: 'Completed',
        paidIn: 500,
        withdrawn: 0,
        accountBalance: 600,
        balanceConfirmed: 'true',
        reasonType: MpesaStatementReasonType.Unmapped,
        otherPartyInfo: '254700000000',
        linkedTransactionId: 'LINK1',
        accountNumber: '12345',
        isProcessed: false,
        isMapped: false,
        createdAt,
        updatedAt,
      },
    ]);
    expect(result.items[0]).not.toHaveProperty('messageBlob');
    expect(result.pagination).toEqual({
      page: 1,
      pageSize: 20,
      totalItems: 1,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    });
  });
});
