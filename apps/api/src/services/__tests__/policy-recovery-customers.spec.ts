import { PolicyService } from '../policy.service';

describe('PolicyService.getRecoveryCustomers', () => {
  function createService(prisma: Record<string, unknown>) {
    return new PolicyService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never
    );
  }

  it('splits no-policy packaged customers by matching M-Pesa without scanning all payments', async () => {
    const prisma = {
      customer: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'c-pay',
            firstName: 'Ann',
            middleName: null,
            lastName: 'Pay',
            idNumber: '12345678',
            createdAt: new Date('2026-01-01T00:00:00Z'),
            createdBy: 'agent-1',
          },
          {
            id: 'c-none',
            firstName: 'Bob',
            middleName: null,
            lastName: 'None',
            idNumber: '87654321',
            createdAt: new Date('2026-01-02T00:00:00Z'),
            createdBy: 'agent-1',
          },
          {
            id: 'c-nopkg',
            firstName: 'No',
            middleName: null,
            lastName: 'Pkg',
            idNumber: '11111111',
            createdAt: new Date('2026-01-03T00:00:00Z'),
            createdBy: 'agent-1',
          },
        ]),
      },
      packageSchemeCustomer: {
        findMany: jest.fn().mockResolvedValue([
          {
            customerId: 'c-pay',
            packageScheme: { package: { id: 1, name: 'Go' } },
          },
          {
            customerId: 'c-none',
            packageScheme: { package: { id: 1, name: 'Go' } },
          },
        ]),
      },
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: 'm1',
          transactionReference: 'TX1',
          paidIn: 100,
          completionTime: new Date('2026-01-01T12:00:00Z'),
          accountNumber: '12345678',
        },
      ]),
      brandAmbassador: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    const service = createService(prisma);
    const result = await service.getRecoveryCustomers('corr');

    expect(prisma.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ policies: { none: {} } }),
      })
    );
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.brandAmbassador.findMany).toHaveBeenCalled();
    expect(result.withPayments).toHaveLength(1);
    expect(result.withPayments[0].id).toBe('c-pay');
    expect(result.withPayments[0].payments).toHaveLength(1);
    expect(result.withoutPayments).toHaveLength(1);
    expect(result.withoutPayments[0].id).toBe('c-none');
  });

  it('scopes customers by createdBy when provided', async () => {
    const prisma = {
      customer: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      packageSchemeCustomer: { findMany: jest.fn() },
      $queryRaw: jest.fn(),
    };
    const service = createService(prisma);
    await service.getRecoveryCustomers('corr', 'agent-9');
    expect(prisma.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdBy: 'agent-9',
          policies: { none: {} },
        }),
      })
    );
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
