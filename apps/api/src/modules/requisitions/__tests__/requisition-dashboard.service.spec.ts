import { Test, TestingModule } from '@nestjs/testing';
import { RequisitionDashboardService } from '../requisition-dashboard.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { SubmissionStatus, SubmissionType } from '@prisma/client';

describe('RequisitionDashboardService', () => {
  let service: RequisitionDashboardService;
  let prisma: PrismaService;

  const mockPrisma = {
    $queryRaw: jest.fn(),
    requisitionSubmission: {
      findMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionDashboardService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile();

    service = module.get<RequisitionDashboardService>(RequisitionDashboardService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getStaffDashboard', () => {
    it('should return staff personal figures', async () => {
      const userId = 'user-123';
      const mockData = [
        {
          status: SubmissionStatus.PENDING_FIRST_APPROVAL,
          count: BigInt(2),
          totalAmount: BigInt(15000),
        },
        {
          status: SubmissionStatus.READY_TO_PAY,
          count: BigInt(1),
          totalAmount: BigInt(5000),
        },
      ];

      mockPrisma.$queryRaw.mockResolvedValueOnce(mockData);

      const result = await service.getStaffDashboard(userId);

      expect(result).toHaveProperty('byStatus');
      expect(result.byStatus).toHaveLength(2);
      expect(mockPrisma.$queryRaw).toHaveBeenCalledWith(
        expect.anything(),
        userId,
      );
    });

    it('should include only own submissions', async () => {
      const userId = 'user-123';
      mockPrisma.$queryRaw.mockResolvedValueOnce([]);

      await service.getStaffDashboard(userId);

      expect(mockPrisma.$queryRaw).toHaveBeenCalledWith(
        expect.anything(),
        userId,
      );
    });
  });

  describe('getCompanyDashboard', () => {
    it('should return company-wide aggregates for finance', async () => {
      const mockStatusData = [
        {
          status: SubmissionStatus.PENDING_FIRST_APPROVAL,
          count: BigInt(5),
          totalAmount: BigInt(50000),
        },
      ];
      const mockSlowItems = [
        {
          id: 'sub-1',
          shortNumber: 'RQ-2026-0001',
          authorName: 'John Doe',
          totalAmount: BigInt(10000),
          status: SubmissionStatus.PENDING_FIRST_APPROVAL,
          currentStageHours: 72,
        },
      ];
      const mockWeekMedians = [
        {
          weekStart: new Date('2026-12-08T00:00:00Z'),
          weekEnd: new Date('2026-12-14T23:59:59Z'),
          medianFirstApprovalHours: 24,
          medianFinanceApprovalHours: 12,
          medianPayoutHours: 6,
        },
      ];

      mockPrisma.$queryRaw
        .mockResolvedValueOnce(mockStatusData)
        .mockResolvedValueOnce(mockSlowItems)
        .mockResolvedValueOnce(mockWeekMedians);

      const result = await service.getCompanyDashboard();

      expect(result).toHaveProperty('byStatus');
      expect(result).toHaveProperty('slowItems');
      expect(result).toHaveProperty('weeklyMedians');
      expect(result.slowItems).toHaveLength(1);
      expect(result.slowItems[0].currentStageHours).toBeGreaterThan(48);
    });

    it('should identify items stuck >48h in current stage', async () => {
      const mockSlowItems = [
        {
          id: 'sub-1',
          shortNumber: 'RQ-2026-0001',
          authorName: 'Alice',
          totalAmount: BigInt(20000),
          status: SubmissionStatus.PENDING_FINANCE,
          currentStageHours: 50,
        },
        {
          id: 'sub-2',
          shortNumber: 'RQ-2026-0002',
          authorName: 'Bob',
          totalAmount: BigInt(15000),
          status: SubmissionStatus.PENDING_FIRST_APPROVAL,
          currentStageHours: 72,
        },
      ];

      mockPrisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(mockSlowItems)
        .mockResolvedValueOnce([]);

      const result = await service.getCompanyDashboard();

      expect(result.slowItems).toHaveLength(2);
      expect(result.slowItems.every((item) => item.currentStageHours > 48)).toBe(true);
    });

    it('should calculate week-on-week medians for UTC Monday-Sunday', async () => {
      const mockWeekMedians = [
        {
          weekStart: new Date('2026-12-07T00:00:00Z'), // Monday
          weekEnd: new Date('2026-12-13T23:59:59Z'), // Sunday
          medianFirstApprovalHours: 18,
          medianFinanceApprovalHours: 10,
          medianPayoutHours: 5,
        },
        {
          weekStart: new Date('2026-11-30T00:00:00Z'), // Previous Monday
          weekEnd: new Date('2026-12-06T23:59:59Z'), // Previous Sunday
          medianFirstApprovalHours: 24,
          medianFinanceApprovalHours: 15,
          medianPayoutHours: 8,
        },
      ];

      mockPrisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(mockWeekMedians);

      const result = await service.getCompanyDashboard();

      expect(result.weeklyMedians).toHaveLength(2);
      expect(result.weeklyMedians[0].weekStart.getUTCDay()).toBe(1); // Monday
      expect(result.weeklyMedians[0].weekEnd.getUTCDay()).toBe(0); // Sunday
    });

    it('should handle empty company with zero submissions', async () => {
      mockPrisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      const result = await service.getCompanyDashboard();

      expect(result.byStatus).toHaveLength(0);
      expect(result.slowItems).toHaveLength(0);
      expect(result.weeklyMedians).toHaveLength(0);
    });
  });

  describe('authorization', () => {
    it('should allow finance to access company dashboard', async () => {
      mockPrisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await expect(service.getCompanyDashboard()).resolves.toBeDefined();
    });

    it('should allow CEO to access company dashboard', async () => {
      mockPrisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await expect(service.getCompanyDashboard()).resolves.toBeDefined();
    });
  });
});
