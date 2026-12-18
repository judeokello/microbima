/// <reference types="jest" />
import { markReportItemsMappedIfPaymentExists } from '../mpesa-report-item-flags.util';
import { PrismaService } from '../../prisma/prisma.service';

describe('markReportItemsMappedIfPaymentExists', () => {
  const prisma = {
    policyPayment: { findFirst: jest.fn() },
    mpesaPaymentReportItem: { updateMany: jest.fn() },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('marks every report row for a receipt that already has a live payment', async () => {
    prisma.policyPayment.findFirst.mockResolvedValue({ id: 9 });
    prisma.mpesaPaymentReportItem.updateMany.mockResolvedValue({ count: 2 });

    const marked = await markReportItemsMappedIfPaymentExists(
      prisma as unknown as PrismaService,
      'RKTQDM7W6S'
    );

    expect(marked).toBe(true);
    expect(prisma.policyPayment.findFirst).toHaveBeenCalledWith({
      where: { transactionReference: 'RKTQDM7W6S', detachedAt: null },
      select: { id: true },
    });
    expect(prisma.mpesaPaymentReportItem.updateMany).toHaveBeenCalledWith({
      where: {
        transactionReference: 'RKTQDM7W6S',
        OR: [{ isMapped: false }, { isProcessed: false }],
      },
      data: { isMapped: true, isProcessed: true },
    });
  });

  it('leaves report rows unchanged when the receipt has no live payment', async () => {
    prisma.policyPayment.findFirst.mockResolvedValue(null);

    const marked = await markReportItemsMappedIfPaymentExists(
      prisma as unknown as PrismaService,
      'RKTQDM7W6S'
    );

    expect(marked).toBe(false);
    expect(prisma.mpesaPaymentReportItem.updateMany).not.toHaveBeenCalled();
  });
});
