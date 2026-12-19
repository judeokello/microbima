/// <reference types="jest" />
import {
  loadSchemeNamesByCustomerPackage,
  schemeLookupKey,
} from '../scheme-name-lookup.util';

describe('loadSchemeNamesByCustomerPackage', () => {
  const prisma = {
    packageSchemeCustomer: { findMany: jest.fn() },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('loads scheme names once for the requested customers', async () => {
    prisma.packageSchemeCustomer.findMany.mockResolvedValue([
      {
        id: 2,
        customerId: 'cust-1',
        packageScheme: { packageId: 10, scheme: { schemeName: 'Maisha' } },
      },
      {
        id: 3,
        customerId: 'cust-2',
        packageScheme: { packageId: 11, scheme: { schemeName: 'Mfariji Go' } },
      },
    ]);

    const names = await loadSchemeNamesByCustomerPackage(prisma, [
      { customerId: 'cust-1', packageId: 10 },
      { customerId: 'cust-1', packageId: 10 },
      { customerId: 'cust-2', packageId: 11 },
    ]);

    expect(prisma.packageSchemeCustomer.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.packageSchemeCustomer.findMany).toHaveBeenCalledWith({
      where: { customerId: { in: ['cust-1', 'cust-2'] } },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        customerId: true,
        packageScheme: {
          select: {
            packageId: true,
            scheme: { select: { schemeName: true } },
          },
        },
      },
    });
    expect(names.get(schemeLookupKey('cust-1', 10))).toBe('Maisha');
    expect(names.get(schemeLookupKey('cust-2', 11))).toBe('Mfariji Go');
  });

  it('keeps the lowest enrollment id when a package has two scheme rows', async () => {
    prisma.packageSchemeCustomer.findMany.mockResolvedValue([
      {
        id: 4,
        customerId: 'cust-1',
        packageScheme: { packageId: 10, scheme: { schemeName: 'First' } },
      },
      {
        id: 9,
        customerId: 'cust-1',
        packageScheme: { packageId: 10, scheme: { schemeName: 'Second' } },
      },
    ]);

    const names = await loadSchemeNamesByCustomerPackage(prisma, [
      { customerId: 'cust-1', packageId: 10 },
    ]);

    expect(names.get(schemeLookupKey('cust-1', 10))).toBe('First');
  });

  it('does not query when there are no pairs', async () => {
    const names = await loadSchemeNamesByCustomerPackage(prisma, []);
    expect(prisma.packageSchemeCustomer.findMany).not.toHaveBeenCalled();
    expect(names.size).toBe(0);
  });
});
