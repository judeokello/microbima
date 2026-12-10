import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../../prisma/prisma.service';
import { RequisitionService } from '../requisition.service';
import { RequisitionActivityService } from '../requisition-activity.service';
import { RequisitionNumberService } from '../requisition-number.service';
import { RequisitionSetupService } from '../requisition-setup.service';
import { ValidationException } from '../../../exceptions/validation.exception';
import { ErrorCodes } from '../../../enums/error-codes.enum';
import { SubmissionStatus, SubmissionType, LineDecision } from '@prisma/client';

describe('RequisitionService - Submit Operations', () => {
  let service: RequisitionService;
  let prisma: PrismaService;
  let activityService: RequisitionActivityService;
  let numberService: RequisitionNumberService;

  const mockUserId = '00000000-0000-0000-0000-000000000001';
  const mockRequisitionRoleUserId = '00000000-0000-0000-0000-000000000002';
  const mockSchemeId = 1;
  const mockPurposeId = '00000000-0000-0000-0000-000000000010';
  const mockCorrelationId = 'test-correlation-id';

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionService,
        {
          provide: PrismaService,
          useValue: {
            requisitionSubmission: {
              findUnique: jest.fn(),
              update: jest.fn(),
            },
            requisitionFile: {
              count: jest.fn(),
            },
            requisitionLine: {
              findMany: jest.fn(),
              update: jest.fn(),
            },
            scheme: {
              findUnique: jest.fn(),
            },
            $transaction: jest.fn((callback) => callback(this)),
          },
        },
        {
          provide: RequisitionActivityService,
          useValue: {
            logSubmitted: jest.fn(),
            logWithdrawn: jest.fn(),
          },
        },
        {
          provide: RequisitionNumberService,
          useValue: {
            allocateShortNumber: jest.fn().mockResolvedValue('RQ-2026-0001'),
          },
        },
        {
          provide: RequisitionSetupService,
          useValue: {
            getSetup: jest.fn().mockResolvedValue({}),
            isCeoUnavailable: jest.fn().mockResolvedValue(false),
            getEffectiveFirstApprover: jest.fn().mockResolvedValue('CEO_USER_ID'),
            getEffectiveFinanceApprover: jest.fn().mockResolvedValue('FINANCE_USER_ID'),
          },
        },
      ],
    }).compile();

    service = module.get<RequisitionService>(RequisitionService);
    prisma = module.get<PrismaService>(PrismaService);
    activityService = module.get<RequisitionActivityService>(RequisitionActivityService);
    numberService = module.get<RequisitionNumberService>(RequisitionNumberService);
  });

  describe('withdraw - before first decision (FR-011)', () => {
    it('should allow withdraw before any first decision', async () => {
      const submissionId = '00000000-0000-0000-0000-000000000100';
      const submission = {
        id: submissionId,
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        authorUserId: mockUserId,
        shortNumber: 'RQ-2026-0001',
        lines: [
          {
            id: 'line-1',
            firstDecision: LineDecision.PENDING,
            financeDecision: LineDecision.PENDING,
          },
          {
            id: 'line-2',
            firstDecision: LineDecision.PENDING,
            financeDecision: LineDecision.PENDING,
          },
        ],
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(submission as any);
      // Service queries lines that already have a first decision — none yet
      jest.spyOn(prisma.requisitionLine, 'findMany').mockResolvedValue([]);
      jest.spyOn(prisma, '$transaction').mockImplementation(async (callback: any) => {
        const mockTx = {
          requisitionSubmission: {
            update: jest.fn().mockResolvedValue({
              ...submission,
              status: SubmissionStatus.DRAFT,
            }),
          },
        };
        return callback(mockTx);
      });

      const result = await service.withdraw(submissionId, mockUserId, mockCorrelationId);

      expect(result.status).toBe(SubmissionStatus.DRAFT);
      expect(activityService.logWithdrawn).toHaveBeenCalledWith(
        submissionId,
        mockUserId,
        mockCorrelationId,
        expect.anything(),
      );
    });

    it('should refuse withdraw after any first decision (FR-011)', async () => {
      const submissionId = '00000000-0000-0000-0000-000000000100';
      const submission = {
        id: submissionId,
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        authorUserId: mockUserId,
        lines: [
          {
            id: 'line-1',
            firstDecision: LineDecision.APPROVED, // Already decided
            financeDecision: LineDecision.PENDING,
          },
          {
            id: 'line-2',
            firstDecision: LineDecision.PENDING,
            financeDecision: LineDecision.PENDING,
          },
        ],
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(submission as any);
      jest.spyOn(prisma.requisitionLine, 'findMany').mockResolvedValue(submission.lines as any);

      await expect(
        service.withdraw(submissionId, mockUserId, mockCorrelationId),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse withdraw after decline decision', async () => {
      const submissionId = '00000000-0000-0000-0000-000000000100';
      const submission = {
        id: submissionId,
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        authorUserId: mockUserId,
        lines: [
          {
            id: 'line-1',
            firstDecision: LineDecision.DECLINED, // Already decided
            financeDecision: LineDecision.PENDING,
          },
        ],
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(submission as any);
      jest.spyOn(prisma.requisitionLine, 'findMany').mockResolvedValue(submission.lines as any);

      await expect(
        service.withdraw(submissionId, mockUserId, mockCorrelationId),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse withdraw of another user\'s submission', async () => {
      const submissionId = '00000000-0000-0000-0000-000000000100';
      const otherUserId = '00000000-0000-0000-0000-999999999999';
      const submission = {
        id: submissionId,
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        authorUserId: otherUserId, // Different author
        lines: [
          {
            id: 'line-1',
            firstDecision: LineDecision.PENDING,
          },
        ],
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(submission as any);

      await expect(
        service.withdraw(submissionId, mockUserId, mockCorrelationId),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse withdraw of draft submission', async () => {
      const submissionId = '00000000-0000-0000-0000-000000000100';
      const submission = {
        id: submissionId,
        status: SubmissionStatus.DRAFT, // Cannot withdraw draft
        authorUserId: mockUserId,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(submission as any);

      await expect(
        service.withdraw(submissionId, mockUserId, mockCorrelationId),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse withdraw of paid submission', async () => {
      const submissionId = '00000000-0000-0000-0000-000000000100';
      const submission = {
        id: submissionId,
        status: SubmissionStatus.PAID, // Cannot withdraw paid
        authorUserId: mockUserId,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(submission as any);

      await expect(
        service.withdraw(submissionId, mockUserId, mockCorrelationId),
      ).rejects.toThrow(ValidationException);
    });
  });

  describe('createDraft - requisition role check (FR-001)', () => {
    it('should refuse create without requisition role', async () => {
      // Mock user without requisition role
      const userWithoutRole = {
        id: mockUserId,
        roles: ['support'], // No requisition role
      };

      await expect(
        service.createDraft(
          {
            type: SubmissionType.REQUISITION,
            lines: [
              {
                amountKes: 1000,
                purposeId: mockPurposeId,
                description: 'Test',
                schemeId: mockSchemeId,
              },
            ],
          },
          mockUserId,
          mockCorrelationId,
          false, // hasRequisitionRole = false
        ),
      ).rejects.toThrow(ValidationException);
    });

    it('should allow create with requisition role', async () => {
      const draft = {
        id: '00000000-0000-0000-0000-000000000100',
        type: SubmissionType.REQUISITION,
        status: SubmissionStatus.DRAFT,
        authorUserId: mockRequisitionRoleUserId,
        lines: [],
      };

      jest.spyOn(prisma, '$transaction').mockResolvedValue(draft);

      const result = await service.createDraft(
        {
          type: SubmissionType.REQUISITION,
          lines: [
            {
              amountKes: 1000,
              purposeId: mockPurposeId,
              description: 'Test',
              schemeId: mockSchemeId,
            },
          ],
        },
        mockRequisitionRoleUserId,
        mockCorrelationId,
        true, // hasRequisitionRole = true
      );

      expect(result.id).toBe(draft.id);
    });
  });

  describe('submit - CEO/finance must have requisition role (FR-001)', () => {
    it('should refuse CEO creating submission without requisition role', async () => {
      const ceoUserId = '00000000-0000-0000-0000-000000000003';

      await expect(
        service.createDraft(
          {
            type: SubmissionType.REQUISITION,
            lines: [
              {
                amountKes: 1000,
                purposeId: mockPurposeId,
                description: 'Test',
                schemeId: mockSchemeId,
              },
            ],
          },
          ceoUserId,
          mockCorrelationId,
          false, // CEO without requisition role
        ),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse finance creating submission without requisition role', async () => {
      const financeUserId = '00000000-0000-0000-0000-000000000004';

      await expect(
        service.createDraft(
          {
            type: SubmissionType.REQUISITION,
            lines: [
              {
                amountKes: 1000,
                purposeId: mockPurposeId,
                description: 'Test',
                schemeId: mockSchemeId,
              },
            ],
          },
          financeUserId,
          mockCorrelationId,
          false, // Finance without requisition role
        ),
      ).rejects.toThrow(ValidationException);
    });
  });

  describe('submit - allocate short number on first submit (FR-010)', () => {
    it('should allocate short number on first submit', async () => {
      const draftId = '00000000-0000-0000-0000-000000000100';
      const draft = {
        id: draftId,
        type: SubmissionType.REQUISITION,
        status: SubmissionStatus.DRAFT,
        authorUserId: mockUserId,
        shortNumber: null, // No short number yet
        lines: [
          {
            id: 'line-1',
            amountKes: 1000,
            schemeId: mockSchemeId,
          },
        ],
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(draft as any);
      jest.spyOn(prisma.requisitionFile, 'count').mockResolvedValue(0);
      jest.spyOn(prisma, '$transaction').mockImplementation(async (callback: any) => {
        const mockTx = {
          scheme: {
            findUnique: jest.fn().mockResolvedValue({
              id: mockSchemeId,
              schemeName: 'Test Scheme',
              isActive: true,
            }),
          },
          requisitionLine: {
            update: jest.fn().mockResolvedValue({}),
          },
          requisitionSubmission: {
            update: jest.fn().mockResolvedValue({
              ...draft,
              status: SubmissionStatus.PENDING_FIRST_APPROVAL,
              shortNumber: 'RQ-2026-0001',
              lines: draft.lines,
            }),
          },
        };
        return callback(mockTx);
      });

      const result = await service.submit(draftId, mockUserId, mockCorrelationId);

      expect(result.shortNumber).toBe('RQ-2026-0001');
      expect(numberService.allocateShortNumber).toHaveBeenCalled();
    });

    it('should keep existing short number on resubmit after withdraw', async () => {
      const draftId = '00000000-0000-0000-0000-000000000100';
      const existingShortNumber = 'RQ-2026-0005';
      const draft = {
        id: draftId,
        type: SubmissionType.REQUISITION,
        status: SubmissionStatus.DRAFT,
        authorUserId: mockUserId,
        shortNumber: existingShortNumber, // Already has short number from previous submit
        lines: [
          {
            id: 'line-1',
            amountKes: 1000,
            schemeId: mockSchemeId,
          },
        ],
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(draft as any);
      jest.spyOn(prisma.requisitionFile, 'count').mockResolvedValue(0);
      jest.spyOn(prisma.scheme, 'findUnique').mockResolvedValue({ id: mockSchemeId, name: 'Test Scheme', isActive: true } as any);
      jest.spyOn(prisma, '$transaction').mockResolvedValue({
        ...draft,
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
      });

      const result = await service.submit(draftId, mockUserId, mockCorrelationId);

      expect(result.shortNumber).toBe(existingShortNumber);
      expect(numberService.allocateShortNumber).not.toHaveBeenCalled(); // Should not allocate new number
    });
  });
});
