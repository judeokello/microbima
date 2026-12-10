import { Test, TestingModule } from '@nestjs/testing';
import { RequisitionActivityService } from '../requisition-activity.service';
import { PrismaService } from '../../../prisma/prisma.service';

describe('RequisitionActivityService', () => {
  let service: RequisitionActivityService;
  let prisma: any;

  beforeEach(async () => {
    const mockPrisma: any = {
      requisitionActivityEvent: {
        create: jest.fn(),
      },
      $transaction: jest.fn((callback: any) => callback(mockPrisma)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionActivityService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile();

    service = module.get<RequisitionActivityService>(RequisitionActivityService);
    prisma = module.get(PrismaService);
  });

  describe('recordActivity', () => {
    it('should record activity in the same transaction', async () => {
      const activityData = {
        entityType: 'REQUISITION_SUBMISSION',
        submissionId: 'submission-123',
        lineId: null,
        actorUserId: 'user-456',
        fromState: 'DRAFT',
        toState: 'PENDING_FIRST_APPROVAL',
        reason: 'Submitted for approval',
        correlationId: 'corr-789',
        metadata: { action: 'submit' },
      };

      const createdActivity = {
        id: 'activity-uuid-1',
        createdAt: new Date(),
        ...activityData,
      };

      prisma.requisitionActivityEvent.create.mockResolvedValue(createdActivity);

      const result = await service.recordActivity(activityData);

      expect(result).toEqual(createdActivity);
      expect(prisma.requisitionActivityEvent.create).toHaveBeenCalledWith({
        data: activityData,
      });
    });

    it('should rollback action transaction if activity insert fails', async () => {
      const activityData = {
        entityType: 'REQUISITION_LINE',
        submissionId: 'submission-123',
        lineId: 'line-456',
        actorUserId: 'user-789',
        fromState: 'PENDING',
        toState: 'APPROVED',
        reason: null,
        correlationId: 'corr-abc',
        metadata: null,
      };

      const dbError = new Error('Database connection lost');
      prisma.requisitionActivityEvent.create.mockRejectedValue(dbError);

      // Mock transaction that should rollback if activity fails
      let actionExecuted = false;
      const mockBusinessLogic = async (tx: any) => {
        // Simulate business logic execution
        actionExecuted = true;

        // Try to record activity
        await service.recordActivity(activityData, tx);
      };

      prisma.$transaction.mockImplementation(async (callback: any) => {
        try {
          await callback(prisma);
        } catch (error) {
          // Transaction should rollback
          actionExecuted = false;
          throw error;
        }
      });

      await expect(
        prisma.$transaction(async (tx: any) => mockBusinessLogic(tx))
      ).rejects.toThrow('Database connection lost');

      // Action should not be persisted
      expect(actionExecuted).toBe(false);
    });

    it('should handle activity with minimal required fields', async () => {
      const minimalActivity = {
        entityType: 'REQUISITION_SETUP',
        submissionId: null,
        lineId: null,
        actorUserId: 'user-admin',
        fromState: null,
        toState: 'UPDATED',
        reason: null,
        correlationId: 'corr-setup',
        metadata: null,
      };

      const createdActivity = {
        id: 'activity-uuid-2',
        createdAt: new Date(),
        ...minimalActivity,
      };

      prisma.requisitionActivityEvent.create.mockResolvedValue(createdActivity);

      const result = await service.recordActivity(minimalActivity);

      expect(result).toEqual(createdActivity);
    });

    it('should record different entity types correctly', async () => {
      const entityTypes = [
        'REQUISITION_SUBMISSION',
        'REQUISITION_LINE',
        'REQUISITION_FILE',
        'REQUISITION_PAYOUT',
        'REQUISITION_SETUP',
        'REQUISITION_NOTIFICATION',
        'REQUISITION_NUDGE',
      ];

      for (const entityType of entityTypes) {
        const activityData = {
          entityType,
          submissionId: 'submission-123',
          lineId: null,
          actorUserId: 'user-456',
          fromState: 'OLD',
          toState: 'NEW',
          reason: null,
          correlationId: `corr-${entityType}`,
          metadata: null,
        };

        const createdActivity = {
          id: `activity-${entityType}`,
          createdAt: new Date(),
          ...activityData,
        };

        prisma.requisitionActivityEvent.create.mockResolvedValue(createdActivity);

        const result = await service.recordActivity(activityData);

        expect(result.entityType).toBe(entityType);
      }
    });

    it('should include metadata when provided', async () => {
      const activityWithMetadata = {
        entityType: 'REQUISITION_LINE',
        submissionId: 'submission-123',
        lineId: 'line-789',
        actorUserId: 'user-ceo',
        fromState: 'PENDING',
        toState: 'DECLINED',
        reason: 'Insufficient budget',
        correlationId: 'corr-decline',
        metadata: {
          declinedAmount: 50000,
          originalAmount: 60000,
          budgetRemaining: 40000,
        },
      };

      const createdActivity = {
        id: 'activity-metadata',
        createdAt: new Date(),
        ...activityWithMetadata,
      };

      prisma.requisitionActivityEvent.create.mockResolvedValue(createdActivity);

      const result = await service.recordActivity(activityWithMetadata);

      expect(result.metadata).toEqual(activityWithMetadata.metadata);
    });

    it('should use provided transaction client when available', async () => {
      const mockTxClient = {
        requisitionActivityEvent: {
          create: jest.fn(),
        },
      };

      const activityData = {
        entityType: 'REQUISITION_SUBMISSION',
        submissionId: 'submission-tx',
        lineId: null,
        actorUserId: 'user-tx',
        fromState: 'OLD',
        toState: 'NEW',
        reason: null,
        correlationId: 'corr-tx',
        metadata: null,
      };

      const createdActivity = {
        id: 'activity-tx',
        createdAt: new Date(),
        ...activityData,
      };

      mockTxClient.requisitionActivityEvent.create.mockResolvedValue(createdActivity);

      await service.recordActivity(activityData, mockTxClient as any);

      expect(mockTxClient.requisitionActivityEvent.create).toHaveBeenCalled();
      expect(prisma.requisitionActivityEvent.create).not.toHaveBeenCalled();
    });
  });

  describe('getSubmissionActivity', () => {
    it('should retrieve all activity for a submission', async () => {
      const submissionId = 'submission-123';
      const activities = [
        {
          id: 'activity-1',
          entityType: 'REQUISITION_SUBMISSION',
          submissionId,
          lineId: null,
          actorUserId: 'user-1',
          fromState: null,
          toState: 'DRAFT',
          reason: 'Created',
          correlationId: 'corr-1',
          metadata: null,
          createdAt: new Date('2026-01-01'),
        },
        {
          id: 'activity-2',
          entityType: 'REQUISITION_SUBMISSION',
          submissionId,
          lineId: null,
          actorUserId: 'user-1',
          fromState: 'DRAFT',
          toState: 'PENDING_FIRST_APPROVAL',
          reason: 'Submitted',
          correlationId: 'corr-2',
          metadata: null,
          createdAt: new Date('2026-01-02'),
        },
      ];

      const mockFindMany = jest.fn().mockResolvedValue(activities);
      prisma.requisitionActivityEvent = {
        ...prisma.requisitionActivityEvent,
        findMany: mockFindMany,
      };

      const result = await service.getSubmissionActivity(submissionId);

      expect(result).toEqual(activities);
      expect(mockFindMany).toHaveBeenCalledWith({
        where: { submissionId },
        orderBy: { createdAt: 'asc' },
      });
    });
  });

  describe('filterActivityForViewer', () => {
    const events = [
      { id: '1', entityType: 'REQUISITION_SUBMISSION' },
      { id: '2', entityType: 'SETUP' },
      { id: '3', entityType: 'NUDGE' },
    ] as any[];

    it('should keep SETUP rows for finance/CEO/root viewers', () => {
      expect(service.filterActivityForViewer(events, true)).toEqual(events);
    });

    it('should hide SETUP rows for other viewers', () => {
      expect(service.filterActivityForViewer(events, false)).toEqual([
        { id: '1', entityType: 'REQUISITION_SUBMISSION' },
        { id: '3', entityType: 'NUDGE' },
      ]);
    });
  });
});
