import {
  LctExportService,
  LCT_ERRORS_PAGE_SIZE,
  LCT_HISTORY_PAGE_SIZE,
  LCT_PENDING_PAGE_SIZE,
} from '../lct-export.service';

describe('LctExportService pagination', () => {
  it('uses 10 principal groups for pending by default', () => {
    expect(LCT_PENDING_PAGE_SIZE).toBe(10);
  });

  it('uses 30 for history and errors by default', () => {
    expect(LCT_HISTORY_PAGE_SIZE).toBe(30);
    expect(LCT_ERRORS_PAGE_SIZE).toBe(30);
  });

  it('getErrors returns skip/take page of 30', async () => {
    const prisma = {
      lctMemberSyncTarget: {
        count: jest.fn().mockResolvedValue(45),
        findMany: jest.fn().mockResolvedValue([{ id: 'e1' }]),
      },
    };
    const service = new LctExportService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never
    );

    const result = await service.getErrors(2);

    expect(prisma.lctMemberSyncTarget.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 30,
        take: 30,
      })
    );
    expect(result.pagination).toEqual({
      page: 2,
      pageSize: 30,
      total: 45,
      totalPages: 2,
    });
    expect(result.items).toEqual([{ id: 'e1' }]);
  });

  it('listBatches returns skip/take page of 30', async () => {
    const prisma = {
      lctExportBatch: {
        count: jest.fn().mockResolvedValue(5),
        findMany: jest.fn().mockResolvedValue([{ id: 'b1' }]),
      },
    };
    const service = new LctExportService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never
    );

    const result = await service.listBatches(1);

    expect(prisma.lctExportBatch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 0,
        take: 30,
      })
    );
    expect(result.pagination.totalPages).toBe(1);
    expect(result.items).toEqual([{ id: 'b1' }]);
  });

  it('getPending without filters pages distinct principal groups via SQL', async () => {
    const prisma = {
      lctExportBatch: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ count: BigInt(25) }])
        .mockResolvedValueOnce([
          { customerId: 'c1', policyId: 'p1' },
          { customerId: 'c2', policyId: 'p2' },
        ]),
      lctMemberSyncTarget: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      customer: { findMany: jest.fn().mockResolvedValue([]) },
      dependant: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new LctExportService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never
    );

    const result = await service.getPending({ page: 1 });

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(result.pagination).toEqual({
      page: 1,
      pageSize: 10,
      total: 25,
      totalPages: 3,
    });
    expect(result.groups).toHaveLength(2);
    expect(result.groups[0]).toMatchObject({
      customerId: 'c1',
      policyId: 'p1',
      principal: null,
      dependants: [],
    });
  });
});
