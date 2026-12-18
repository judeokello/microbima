import { PrismaService } from '../prisma/prisma.service';

/**
 * When a live policy payment already exists for an M-Pesa receipt, every report
 * row for that receipt should be mapped and processed. Duplicate IPN/STK rows
 * can otherwise keep the default false flags after the payment was saved once.
 */
export async function markReportItemsMappedIfPaymentExists(
  prisma: PrismaService,
  transactionReference: string | null | undefined
): Promise<boolean> {
  if (!transactionReference) {
    return false;
  }

  const payment = await prisma.policyPayment.findFirst({
    where: {
      transactionReference,
      detachedAt: null,
    },
    select: { id: true },
  });

  if (!payment) {
    return false;
  }

  await prisma.mpesaPaymentReportItem.updateMany({
    where: {
      transactionReference,
      OR: [{ isMapped: false }, { isProcessed: false }],
    },
    data: {
      isMapped: true,
      isProcessed: true,
    },
  });

  return true;
}
