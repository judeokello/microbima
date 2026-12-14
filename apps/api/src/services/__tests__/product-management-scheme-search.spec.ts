/// <reference types="jest" />
import { ProductManagementService } from '../product-management.service';

describe('ProductManagementService scheme and customer search', () => {
  let service: ProductManagementService;
  let prisma: {
    packageScheme: { findMany: jest.Mock; count: jest.Mock };
    scheme: { findUnique: jest.Mock };
    packageSchemeCustomer: { findMany: jest.Mock; count: jest.Mock };
  };

  beforeEach(() => {
    prisma = {
      packageScheme: { findMany: jest.fn(), count: jest.fn() },
      scheme: { findUnique: jest.fn() },
      packageSchemeCustomer: { findMany: jest.fn(), count: jest.fn() },
    };
    service = new ProductManagementService(prisma as never, {} as never, {} as never);
  });

  describe('getAllSchemesWithCounts', () => {
    beforeEach(() => {
      prisma.packageScheme.findMany.mockResolvedValue([]);
      prisma.packageScheme.count.mockResolvedValue(0);
    });

    it('passes scheme name contains filter', async () => {
      await service.getAllSchemesWithCounts(1, 20, 'corr', { schemeName: 'waiyaki' });
      expect(prisma.packageScheme.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            scheme: { schemeName: { contains: 'waiyaki', mode: 'insensitive' } },
          },
        }),
      );
      expect(prisma.packageScheme.count).toHaveBeenCalledWith({
        where: {
          scheme: { schemeName: { contains: 'waiyaki', mode: 'insensitive' } },
        },
      });
    });

    it('filters by underwriter only', async () => {
      await service.getAllSchemesWithCounts(1, 20, 'corr', { underwriterId: 3 });
      expect(prisma.packageScheme.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { package: { underwriterId: 3 } },
        }),
      );
    });

    it('filters by package only', async () => {
      await service.getAllSchemesWithCounts(1, 20, 'corr', { packageId: 4 });
      expect(prisma.packageScheme.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { packageId: 4 },
        }),
      );
    });

    it('combines scheme name, underwriter, and package', async () => {
      await service.getAllSchemesWithCounts(1, 20, 'corr', {
        schemeName: 'ood',
        underwriterId: 1,
        packageId: 4,
      });
      expect(prisma.packageScheme.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            scheme: { schemeName: { contains: 'ood', mode: 'insensitive' } },
            packageId: 4,
            package: { underwriterId: 1 },
          },
        }),
      );
    });
  });

  describe('getSchemeCustomers', () => {
    beforeEach(() => {
      prisma.scheme.findUnique.mockResolvedValue({ id: 30 });
      prisma.packageScheme.findMany.mockResolvedValue([{ id: 99 }]);
      prisma.packageSchemeCustomer.findMany.mockResolvedValue([]);
      prisma.packageSchemeCustomer.count.mockResolvedValue(0);
    });

    it('defaults to page size 10 and does not filter by name', async () => {
      await service.getSchemeCustomers(30, 1, 10, 'corr');
      expect(prisma.packageSchemeCustomer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { packageSchemeId: { in: [99] } },
          skip: 0,
          take: 10,
        }),
      );
    });

    it('skips to the selected page only', async () => {
      await service.getSchemeCustomers(30, 3, 10, 'corr');
      expect(prisma.packageSchemeCustomer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 20,
          take: 10,
        }),
      );
    });

    it('matches a partial fragment of a single name', async () => {
      await service.getSchemeCustomers(30, 1, 10, 'corr', 'Leo');
      expect(prisma.packageSchemeCustomer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            packageSchemeId: { in: [99] },
            customer: {
              AND: [
                {
                  OR: [
                    { firstName: { contains: 'Leo', mode: 'insensitive' } },
                    { middleName: { contains: 'Leo', mode: 'insensitive' } },
                    { lastName: { contains: 'Leo', mode: 'insensitive' } },
                  ],
                },
              ],
            },
          },
        }),
      );
    });

    it('matches each name term against first, middle, or last name', async () => {
      await service.getSchemeCustomers(30, 1, 10, 'corr', 'Stephen Obiero');
      expect(prisma.packageSchemeCustomer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            packageSchemeId: { in: [99] },
            customer: {
              AND: [
                {
                  OR: [
                    { firstName: { contains: 'Stephen', mode: 'insensitive' } },
                    { middleName: { contains: 'Stephen', mode: 'insensitive' } },
                    { lastName: { contains: 'Stephen', mode: 'insensitive' } },
                  ],
                },
                {
                  OR: [
                    { firstName: { contains: 'Obiero', mode: 'insensitive' } },
                    { middleName: { contains: 'Obiero', mode: 'insensitive' } },
                    { lastName: { contains: 'Obiero', mode: 'insensitive' } },
                  ],
                },
              ],
            },
          },
        }),
      );
      expect(prisma.packageSchemeCustomer.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          customer: expect.any(Object),
        }),
      });
    });
  });
});
