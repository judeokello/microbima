import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../../prisma/prisma.service';
import { RequisitionService } from '../requisition.service';
import { RequisitionActivityService } from '../requisition-activity.service';
import { RequisitionNumberService } from '../requisition-number.service';
import { RequisitionSetupService } from '../requisition-setup.service';
import { RequisitionStorageService } from '../requisition-storage.service';
import { ValidationException } from '../../../exceptions/validation.exception';
import { ErrorCodes } from '../../../enums/error-codes.enum';
import { SubmissionType, SubmissionStatus } from '@prisma/client';

describe('RequisitionService - Draft Operations', () => {
  let service: RequisitionService;
  let prisma: PrismaService;
  let activityService: RequisitionActivityService;

  const mockUserId = '00000000-0000-0000-0000-000000000001';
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
              create: jest.fn(),
              findUnique: jest.fn(),
              findFirst: jest.fn(),
              update: jest.fn(),
              delete: jest.fn(),
            },
            requisitionLine: {
              createMany: jest.fn(),
              findMany: jest.fn(),
              deleteMany: jest.fn(),
            },
            requisitionFile: {
              count: jest.fn(),
              findMany: jest.fn(),
            },
            requisitionPurpose: {
              findUnique: jest.fn(),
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
            logDraftCreated: jest.fn(),
            logDraftUpdated: jest.fn(),
            logDraftDeleted: jest.fn(),
            logSubmitted: jest.fn(),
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
        {
          provide: RequisitionStorageService,
          useValue: {
            uploadFile: jest.fn(),
            deleteFile: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<RequisitionService>(RequisitionService);
    prisma = module.get<PrismaService>(PrismaService);
    activityService = module.get<RequisitionActivityService>(RequisitionActivityService);
  });

  describe('createDraft', () => {
    it('should create a draft requisition with lines', async () => {
      const draftData = {
        type: SubmissionType.REQUISITION,
        lines: [
          {
            amountKes: 5000,
            purposeId: mockPurposeId,
            description: 'Transport to meeting',
            schemeId: mockSchemeId,
          },
          {
            amountKes: 1000,
            purposeId: mockPurposeId,
            description: 'Lunch allowance',
            schemeId: mockSchemeId,
          },
        ],
        neededByDate: new Date('2026-12-15'),
      };

      const mockDraft = {
        id: '00000000-0000-0000-0000-000000000100',
        type: SubmissionType.REQUISITION,
        status: SubmissionStatus.DRAFT,
        authorUserId: mockUserId,
        shortNumber: null,
        neededByDate: draftData.neededByDate,
        lines: draftData.lines.map((line, index) => ({
          id: `line-${index}`,
          ...line,
          sortOrder: index,
        })),
      };

      jest.spyOn(prisma, '$transaction').mockImplementation(async (callback: any) => {
        const mockTx = {
          requisitionSubmission: {
            create: jest.fn().mockResolvedValue(mockDraft),
          },
        };
        return callback(mockTx);
      });

      const result = await service.createDraft(draftData, mockUserId, mockCorrelationId);

      expect(result.status).toBe(SubmissionStatus.DRAFT);
      expect(result.lines).toHaveLength(2);
      expect(activityService.logDraftCreated).toHaveBeenCalledWith(
        result.id,
        mockUserId,
        mockCorrelationId,
        expect.anything(),
      );
    });

    it('should refuse draft with more than 20 lines (FR-003)', async () => {
      const lines = Array.from({ length: 21 }, (_, i) => ({
        amountKes: 1000,
        purposeId: mockPurposeId,
        description: `Line ${i + 1}`,
        schemeId: mockSchemeId,
      }));

      await expect(
        service.createDraft(
          { type: SubmissionType.REQUISITION, lines },
          mockUserId,
          mockCorrelationId,
        ),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse lines with decimal amounts', async () => {
      await expect(
        service.createDraft(
          {
            type: SubmissionType.REQUISITION,
            lines: [
              {
                amountKes: 1000.5, // Decimal not allowed
                purposeId: mockPurposeId,
                description: 'Test',
                schemeId: mockSchemeId,
              },
            ],
          },
          mockUserId,
          mockCorrelationId,
        ),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse lines with zero or negative amounts', async () => {
      await expect(
        service.createDraft(
          {
            type: SubmissionType.REQUISITION,
            lines: [
              {
                amountKes: 0,
                purposeId: mockPurposeId,
                description: 'Test',
                schemeId: mockSchemeId,
              },
            ],
          },
          mockUserId,
          mockCorrelationId,
        ),
      ).rejects.toThrow(ValidationException);

      await expect(
        service.createDraft(
          {
            type: SubmissionType.REQUISITION,
            lines: [
              {
                amountKes: -100,
                purposeId: mockPurposeId,
                description: 'Test',
                schemeId: mockSchemeId,
              },
            ],
          },
          mockUserId,
          mockCorrelationId,
        ),
      ).rejects.toThrow(ValidationException);
    });
  });

  describe('editDraft', () => {
    it('should allow editing own draft', async () => {
      const draftId = '00000000-0000-0000-0000-000000000100';
      const existingDraft = {
        id: draftId,
        status: SubmissionStatus.DRAFT,
        authorUserId: mockUserId,
        lines: [],
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(existingDraft as any);

      const updateData = {
        neededByDate: new Date('2026-12-20'),
        lines: [
          {
            amountKes: 3000,
            purposeId: mockPurposeId,
            description: 'Updated transport',
            schemeId: mockSchemeId,
          },
        ],
      };

      jest.spyOn(prisma, '$transaction').mockImplementation(async (callback: any) => {
        const mockTx = {
          requisitionLine: {
            deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
          },
          requisitionSubmission: {
            update: jest.fn().mockResolvedValue({
              ...existingDraft,
              ...updateData,
              lines: updateData.lines,
            }),
          },
        };
        return callback(mockTx);
      });

      await service.editDraft(draftId, updateData, mockUserId, mockCorrelationId);

      expect(activityService.logDraftUpdated).toHaveBeenCalledWith(
        draftId,
        mockUserId,
        mockCorrelationId,
        expect.anything(),
      );
    });

    it('should refuse editing non-draft submission', async () => {
      const submissionId = '00000000-0000-0000-0000-000000000100';
      const submission = {
        id: submissionId,
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        authorUserId: mockUserId,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(submission as any);

      await expect(
        service.editDraft(
          submissionId,
          { lines: [{ amountKes: 1000, purposeId: mockPurposeId, description: 'Test', schemeId: mockSchemeId }] },
          mockUserId,
          mockCorrelationId,
        ),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse editing another user\'s draft', async () => {
      const draftId = '00000000-0000-0000-0000-000000000100';
      const otherUserId = '00000000-0000-0000-0000-000000000002';
      const draft = {
        id: draftId,
        status: SubmissionStatus.DRAFT,
        authorUserId: otherUserId,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(draft as any);

      await expect(
        service.editDraft(
          draftId,
          { lines: [] },
          mockUserId,
          mockCorrelationId,
        ),
      ).rejects.toThrow(ValidationException);
    });
  });

  describe('deleteDraft', () => {
    it('should allow deleting own draft', async () => {
      const draftId = '00000000-0000-0000-0000-000000000100';
      const draft = {
        id: draftId,
        status: SubmissionStatus.DRAFT,
        authorUserId: mockUserId,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(draft as any);

      jest.spyOn(prisma, '$transaction').mockImplementation(async (callback: any) => {
        const mockTx = {
          requisitionSubmission: {
            delete: jest.fn().mockResolvedValue(draft),
          },
        };
        return callback(mockTx);
      });

      await service.deleteDraft(draftId, mockUserId, mockCorrelationId);

      expect(activityService.logDraftDeleted).toHaveBeenCalledWith(
        draftId,
        mockUserId,
        mockCorrelationId,
        expect.anything(),
      );
    });

    it('should refuse deleting submitted requisition', async () => {
      const submissionId = '00000000-0000-0000-0000-000000000100';
      const submission = {
        id: submissionId,
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        authorUserId: mockUserId,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(submission as any);

      await expect(
        service.deleteDraft(submissionId, mockUserId, mockCorrelationId),
      ).rejects.toThrow(ValidationException);
    });
  });

  describe('submit - reimbursement file validation', () => {
    it('should refuse submitting reimbursement without files (FR-006)', async () => {
      const draftId = '00000000-0000-0000-0000-000000000100';
      const reimbursementDraft = {
        id: draftId,
        type: SubmissionType.REIMBURSEMENT,
        status: SubmissionStatus.DRAFT,
        authorUserId: mockUserId,
        lines: [
          {
            id: 'line-1',
            amountKes: 5000,
            purposeId: mockPurposeId,
            description: 'Transport reimbursement',
            schemeId: mockSchemeId,
          },
        ],
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(reimbursementDraft as any);
      jest.spyOn(prisma.requisitionFile, 'count').mockResolvedValue(0); // No files

      await expect(
        service.submit(draftId, mockUserId, mockCorrelationId),
      ).rejects.toThrow(ValidationException);
    });

    it('should allow submitting reimbursement with files', async () => {
      const draftId = '00000000-0000-0000-0000-000000000100';
      const reimbursementDraft = {
        id: draftId,
        type: SubmissionType.REIMBURSEMENT,
        status: SubmissionStatus.DRAFT,
        authorUserId: mockUserId,
        lines: [
          {
            id: 'line-1',
            amountKes: 5000,
            purposeId: mockPurposeId,
            description: 'Transport reimbursement',
            schemeId: mockSchemeId,
          },
        ],
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(reimbursementDraft as any);
      jest.spyOn(prisma.requisitionFile, 'count').mockResolvedValue(2); // Has files
      jest.spyOn(prisma, '$transaction').mockResolvedValue({
        ...reimbursementDraft,
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        shortNumber: 'RQ-2026-0001',
      });

      const result = await service.submit(draftId, mockUserId, mockCorrelationId);

      expect(result.status).toBe(SubmissionStatus.PENDING_FIRST_APPROVAL);
      expect(result.shortNumber).toBeTruthy();
    });
  });

  describe('submit - file count validation', () => {
    it('should refuse submission with more than 10 files (FR-006)', async () => {
      const draftId = '00000000-0000-0000-0000-000000000100';
      const draft = {
        id: draftId,
        type: SubmissionType.REQUISITION,
        status: SubmissionStatus.DRAFT,
        authorUserId: mockUserId,
        lines: [{ id: 'line-1', amountKes: 1000 }],
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(draft as any);
      jest.spyOn(prisma.requisitionFile, 'count').mockResolvedValue(11); // More than 10

      await expect(
        service.submit(draftId, mockUserId, mockCorrelationId),
      ).rejects.toThrow(ValidationException);
    });
  });

  describe('submit - inactive scheme snapshot', () => {
    it('should snapshot inactive scheme status at submit (FR-004)', async () => {
      const draftId = '00000000-0000-0000-0000-000000000100';
      const inactiveSchemeId = 999;
      const draft = {
        id: draftId,
        type: SubmissionType.REQUISITION,
        status: SubmissionStatus.DRAFT,
        authorUserId: mockUserId,
        lines: [
          {
            id: 'line-1',
            amountKes: 1000,
            purposeId: mockPurposeId,
            description: 'Test',
            schemeId: inactiveSchemeId,
          },
        ],
      };

      const inactiveScheme = {
        id: inactiveSchemeId,
        schemeName: 'Inactive Test Scheme',
        isActive: false,
      };

      const lineUpdate = jest.fn().mockResolvedValue({});
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(draft as any);
      jest.spyOn(prisma.requisitionFile, 'count').mockResolvedValue(0);

      jest.spyOn(prisma, '$transaction').mockImplementation(async (callback: any) => {
        const mockTx = {
          scheme: {
            findUnique: jest.fn().mockResolvedValue(inactiveScheme),
          },
          requisitionLine: {
            update: lineUpdate,
          },
          requisitionSubmission: {
            update: jest.fn().mockResolvedValue({
              ...draft,
              status: SubmissionStatus.PENDING_FIRST_APPROVAL,
              schemeInactiveAny: true,
              shortNumber: 'RQ-2026-0001',
              lines: draft.lines,
            }),
          },
        };
        return callback(mockTx);
      });

      await service.submit(draftId, mockUserId, mockCorrelationId);

      expect(lineUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            schemeInactiveAtSubmit: true,
            schemeNameAtSubmit: 'Inactive Test Scheme',
          }),
        }),
      );
    });
  });
});
