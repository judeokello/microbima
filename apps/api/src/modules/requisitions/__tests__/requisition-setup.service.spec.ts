import { Test, TestingModule } from '@nestjs/testing';
import { RequisitionSetupService } from '../requisition-setup.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { RequisitionActivityService } from '../requisition-activity.service';
import { RequisitionApprovalSetup } from '@prisma/client';

describe('RequisitionSetupService (US5)', () => {
  let service: RequisitionSetupService;
  let prisma: PrismaService;
  let activityService: { logSetupChanged: jest.Mock };

  const mockSetup: RequisitionApprovalSetup = {
    id: 1,
    financeStandInUserId: null,
    ceoOwnFirstApproverUserId: null,
    financeOwnSecondApproverUserId: null,
    ceoUnavailable: false,
    ceoUnavailableFrom: null,
    ceoUnavailableTo: null,
    smsNudgeEnabled: false,
    updatedAt: new Date(),
    updatedBy: 'system',
  };

  beforeEach(async () => {
    const mockPrisma: any = {
      requisitionApprovalSetup: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn((cb: any) => cb(mockPrisma)),
    };

    activityService = {
      logSetupChanged: jest.fn().mockResolvedValue({}),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionSetupService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
        {
          provide: RequisitionActivityService,
          useValue: activityService,
        },
      ],
    }).compile();

    service = module.get<RequisitionSetupService>(RequisitionSetupService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getSetup', () => {
    it('should return existing setup', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue(mockSetup);

      const result = await service.getSetup();

      expect(result).toEqual(mockSetup);
      expect(prisma.requisitionApprovalSetup.findUnique).toHaveBeenCalledWith({
        where: { id: 1 },
      });
    });

    it('should create default setup if not exists', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue(null);
      jest.spyOn(prisma.requisitionApprovalSetup, 'create').mockResolvedValue(mockSetup);

      const result = await service.getSetup();

      expect(result).toEqual(mockSetup);
      expect(prisma.requisitionApprovalSetup.create).toHaveBeenCalledWith({
        data: {
          id: 1,
          financeStandInUserId: null,
          ceoOwnFirstApproverUserId: null,
          financeOwnSecondApproverUserId: null,
          ceoUnavailable: false,
          ceoUnavailableFrom: null,
          ceoUnavailableTo: null,
          smsNudgeEnabled: false,
          updatedBy: 'system',
        },
      });
    });
  });

  describe('updateSetup', () => {
    beforeEach(() => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue(mockSetup);
    });

    it('should allow finance to update all fields', async () => {
      const updateData = {
        financeStandInUserId: 'stand-in-id',
        ceoOwnFirstApproverUserId: 'ceo-approver-id',
        financeOwnSecondApproverUserId: 'finance-approver-id',
        ceoUnavailable: true,
        ceoUnavailableFrom: new Date('2026-01-01'),
        ceoUnavailableTo: new Date('2026-01-31'),
        smsNudgeEnabled: true,
      };

      const updated = { ...mockSetup, ...updateData, updatedBy: 'finance-user' };
      jest.spyOn(prisma.requisitionApprovalSetup, 'update').mockResolvedValue(updated);

      const result = await service.updateSetup(updateData, 'finance-user', 'corr-setup');

      expect(result).toEqual(updated);
      expect(prisma.requisitionApprovalSetup.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          ...updateData,
          updatedBy: 'finance-user',
        },
      });
      expect(activityService.logSetupChanged).toHaveBeenCalledWith(
        'finance-user',
        'corr-setup',
        updateData,
        prisma,
      );
    });

    it('should allow stand-in to update CEO unavailability only', async () => {
      const updateData = {
        ceoUnavailable: true,
        ceoUnavailableFrom: new Date('2026-01-01'),
        ceoUnavailableTo: new Date('2026-01-31'),
      };

      const updated = { ...mockSetup, ...updateData, updatedBy: 'stand-in-user' };
      jest.spyOn(prisma.requisitionApprovalSetup, 'update').mockResolvedValue(updated);

      const result = await service.updateSetup(updateData, 'stand-in-user', 'corr-standin');

      expect(result).toEqual(updated);
      expect(prisma.requisitionApprovalSetup.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          ...updateData,
          updatedBy: 'stand-in-user',
        },
      });
      expect(activityService.logSetupChanged).toHaveBeenCalled();
    });
  });

  describe('isCeoUnavailable', () => {
    it('should return false when ceoUnavailable flag is false', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        ceoUnavailable: false,
      });

      const result = await service.isCeoUnavailable();

      expect(result).toBe(false);
    });

    it('should return true when ceoUnavailable flag is true and no dates set', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        ceoUnavailable: true,
        ceoUnavailableFrom: null,
        ceoUnavailableTo: null,
      });

      const result = await service.isCeoUnavailable();

      expect(result).toBe(true);
    });

    it('should return true when current date is within unavailable range', async () => {
      const now = new Date();
      const yesterday = new Date(now);
      yesterday.setDate(yesterday.getDate() - 1);
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);

      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        ceoUnavailable: true,
        ceoUnavailableFrom: yesterday,
        ceoUnavailableTo: tomorrow,
      });

      const result = await service.isCeoUnavailable();

      expect(result).toBe(true);
    });

    it('should return false when current date is before unavailable range', async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const nextWeek = new Date();
      nextWeek.setDate(nextWeek.getDate() + 7);

      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        ceoUnavailable: true,
        ceoUnavailableFrom: tomorrow,
        ceoUnavailableTo: nextWeek,
      });

      const result = await service.isCeoUnavailable();

      expect(result).toBe(false);
    });

    it('should return false when current date is after unavailable range', async () => {
      const lastWeek = new Date();
      lastWeek.setDate(lastWeek.getDate() - 7);
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);

      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        ceoUnavailable: true,
        ceoUnavailableFrom: lastWeek,
        ceoUnavailableTo: yesterday,
      });

      const result = await service.isCeoUnavailable();

      expect(result).toBe(false);
    });
  });

  describe('getEffectiveFirstApprover', () => {
    it('should return named approver when present (CEO unavailable case)', async () => {
      const submission = {
        namedFirstApproverUserId: 'named-manager-id',
      };

      const result = await service.getEffectiveFirstApprover(submission);

      expect(result).toBe('named-manager-id');
    });

    it('should return CEO user id when no named approver', async () => {
      const submission = {
        namedFirstApproverUserId: null,
        authorUserId: 'staff-1',
      };

      jest.spyOn(service, 'getCeoUserId').mockResolvedValue('ceo-real-id');

      const result = await service.getEffectiveFirstApprover(submission);

      expect(result).toBe('ceo-real-id');
    });

    it('should return CEO-own approver when author is the CEO', async () => {
      const submission = {
        namedFirstApproverUserId: null,
        authorUserId: 'ceo-real-id',
      };

      jest.spyOn(service, 'getCeoUserId').mockResolvedValue('ceo-real-id');
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        ceoOwnFirstApproverUserId: 'ceo-own-approver',
      });

      const result = await service.getEffectiveFirstApprover(submission);

      expect(result).toBe('ceo-own-approver');
    });
  });

  describe('CEO-own and finance-own routing', () => {
    it('should return CEO-own first approver when set', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        ceoOwnFirstApproverUserId: 'ceo-approver-id',
      });

      const result = await service.getCeoOwnFirstApproverUserId();

      expect(result).toBe('ceo-approver-id');
    });

    it('should return null when CEO-own approver not set', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        ceoOwnFirstApproverUserId: null,
      });

      const result = await service.getCeoOwnFirstApproverUserId();

      expect(result).toBe(null);
    });

    it('should return finance-own second approver when set', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        financeOwnSecondApproverUserId: 'finance-approver-id',
      });

      const result = await service.getFinanceOwnSecondApproverUserId();

      expect(result).toBe('finance-approver-id');
    });

    it('should return null when finance-own second approver not set', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        financeOwnSecondApproverUserId: null,
      });

      const result = await service.getFinanceOwnSecondApproverUserId();

      expect(result).toBe(null);
    });

    it('should identify CEO-own approver correctly', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        ceoOwnFirstApproverUserId: 'ceo-approver-id',
      });

      const isCeoApprover = await service.isCeoOwnApprover('ceo-approver-id');
      const isNotCeoApprover = await service.isCeoOwnApprover('other-user-id');

      expect(isCeoApprover).toBe(true);
      expect(isNotCeoApprover).toBe(false);
    });

    it('should identify finance-own approver correctly', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        financeOwnSecondApproverUserId: 'finance-approver-id',
      });

      const isFinanceApprover = await service.isFinanceOwnApprover('finance-approver-id');
      const isNotFinanceApprover = await service.isFinanceOwnApprover('other-user-id');

      expect(isFinanceApprover).toBe(true);
      expect(isNotFinanceApprover).toBe(false);
    });
  });

  describe('isFinanceStandIn', () => {
    it('should return true when user is finance stand-in', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        financeStandInUserId: 'stand-in-id',
      });

      const result = await service.isFinanceStandIn('stand-in-id');

      expect(result).toBe(true);
    });

    it('should return false when user is not finance stand-in', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        financeStandInUserId: 'stand-in-id',
      });

      const result = await service.isFinanceStandIn('other-user-id');

      expect(result).toBe(false);
    });

    it('should return false when no stand-in is set', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        financeStandInUserId: null,
      });

      const result = await service.isFinanceStandIn('any-user-id');

      expect(result).toBe(false);
    });
  });

  describe('isSmsNudgeEnabled', () => {
    it('should return true when SMS nudge is enabled', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        smsNudgeEnabled: true,
      });

      const result = await service.isSmsNudgeEnabled();

      expect(result).toBe(true);
    });

    it('should return false when SMS nudge is disabled', async () => {
      jest.spyOn(prisma.requisitionApprovalSetup, 'findUnique').mockResolvedValue({
        ...mockSetup,
        smsNudgeEnabled: false,
      });

      const result = await service.isSmsNudgeEnabled();

      expect(result).toBe(false);
    });
  });
});
