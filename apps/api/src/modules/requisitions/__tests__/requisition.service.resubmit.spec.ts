import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../../prisma/prisma.service';
import { RequisitionService } from '../requisition.service';
import { RequisitionActivityService } from '../requisition-activity.service';
import { RequisitionNumberService } from '../requisition-number.service';
import { RequisitionSetupService } from '../requisition-setup.service';
import { ValidationException } from '../../../exceptions/validation.exception';
import {
  SubmissionStatus,
  LineDecision,
  RequisitionSubmission,
  RequisitionLine,
} from '@prisma/client';

/**
 * T033: Tests for edit-approved-line clears decisions; declined resubmit returns to first approver
 *
 * Key requirements:
 * - FR-013: Changing approved line clears decisions and returns to first approver
 * - FR-013: Resubmitting declined line returns to same first approver
 * - Lines not changed keep their decisions
 */
describe('RequisitionService - Resubmit Logic (FR-013)', () => {
  let service: RequisitionService;
  let prisma: PrismaService;
  let activityService: RequisitionActivityService;
  let numberService: RequisitionNumberService;

  const mockPrisma: any = {
    requisitionSubmission: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    requisitionLine: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn((callback: any) => callback(mockPrisma)),
  };

  const mockActivityService = {
    logLineResubmitted: jest.fn(),
    logDraftUpdated: jest.fn(),
  };

  const mockNumberService = {
    allocateShortNumber: jest.fn(),
  };

  const mockSetupService = {
    getSetup: jest.fn().mockResolvedValue({}),
    isCeoUnavailable: jest.fn().mockResolvedValue(false),
    getEffectiveFirstApprover: jest.fn().mockResolvedValue('CEO_USER_ID'),
    getEffectiveFinanceApprover: jest.fn().mockResolvedValue('FINANCE_USER_ID'),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RequisitionActivityService, useValue: mockActivityService },
        { provide: RequisitionNumberService, useValue: mockNumberService },
        { provide: RequisitionSetupService, useValue: mockSetupService },
      ],
    }).compile();

    service = module.get<RequisitionService>(RequisitionService);
    prisma = module.get<PrismaService>(PrismaService);
    activityService = module.get<RequisitionActivityService>(RequisitionActivityService);
    numberService = module.get<RequisitionNumberService>(RequisitionNumberService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('Resubmit Declined Lines (FR-013)', () => {
    it('should allow author to edit declined line and return to first approver', async () => {
      const submissionId = 'submission-1';
      const authorId = 'author-1';
      const correlationId = 'req-001';

      const submission: Partial<RequisitionSubmission> = {
        id: submissionId,
        authorUserId: authorId,
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        namedFirstApproverUserId: 'ceo-user', // Track original first approver
      };

      const declinedLine: Partial<RequisitionLine> = {
        id: 'line-1',
        submissionId,
        amountKes: 5000,
        purposeId: 'purpose-1',
        description: 'Old description',
        schemeId: 1,
        firstDecision: LineDecision.DECLINED,
        firstDeclineNote: 'Not justified',
        firstDecisionBy: 'ceo-user',
        firstDecisionAt: new Date(),
        financeDecision: LineDecision.PENDING,
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({ ...submission, lines: [declinedLine] });
      mockPrisma.requisitionLine.findMany.mockResolvedValue([declinedLine]);

      // Author edits the declined line
      const editData = {
        lines: [
          {
            id: 'line-1',
            amountKes: 4500, // Changed amount
            purposeId: 'purpose-1',
            description: 'Updated justification', // Changed description
            schemeId: 1,
          },
        ],
      };

      await service.resubmitDeclinedLines(submissionId, editData, authorId, correlationId);

      // Should clear first decision and return to same approver
      expect(mockPrisma.requisitionLine.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'line-1' },
          data: expect.objectContaining({
            amountKes: 4500,
            description: 'Updated justification',
            firstDecision: LineDecision.PENDING, // Cleared
            firstDeclineNote: null,
            firstDecisionBy: null,
            firstDecisionAt: null,
          }),
        }),
      );

      // Activity should be logged
      expect(mockActivityService.logLineResubmitted).toHaveBeenCalledWith(
        submissionId,
        'line-1',
        authorId,
        correlationId,
        expect.any(Object),
      );
    });

    it('should refuse resubmit by non-author', async () => {
      const submissionId = 'submission-1';
      const otherUserId = 'other-user';
      const correlationId = 'req-001';

      const submission: Partial<RequisitionSubmission> = {
        id: submissionId,
        authorUserId: 'author-1', // Different from otherUserId
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(submission);

      const editData = { lines: [{ id: 'line-1', amountKes: 5000, purposeId: 'purpose-1', description: 'Test', schemeId: 1 }] };

      await expect(
        service.resubmitDeclinedLines(submissionId, editData, otherUserId, correlationId),
      ).rejects.toThrow(ValidationException);

      await expect(
        service.resubmitDeclinedLines(submissionId, editData, otherUserId, correlationId),
      ).rejects.toThrow(/only.*your own/i);
    });

    it('should refuse resubmit after submission is paid', async () => {
      const submissionId = 'submission-1';
      const authorId = 'author-1';
      const correlationId = 'req-001';

      const submission: Partial<RequisitionSubmission> = {
        id: submissionId,
        authorUserId: authorId,
        status: SubmissionStatus.PAID, // Closed!
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(submission);

      const editData = { lines: [{ id: 'line-1', amountKes: 5000, purposeId: 'purpose-1', description: 'Test', schemeId: 1 }] };

      await expect(
        service.resubmitDeclinedLines(submissionId, editData, authorId, correlationId),
      ).rejects.toThrow(ValidationException);

      await expect(
        service.resubmitDeclinedLines(submissionId, editData, authorId, correlationId),
      ).rejects.toThrow(/paid.*closed/i);
    });
  });

  describe('Edit Approved Line Clears Decisions (FR-013)', () => {
    it('should clear decisions when approved line is edited', async () => {
      const submissionId = 'submission-1';
      const authorId = 'author-1';
      const correlationId = 'req-001';

      const submission: Partial<RequisitionSubmission> = {
        id: submissionId,
        authorUserId: authorId,
        status: SubmissionStatus.PENDING_FINANCE,
      };

      const approvedLine: Partial<RequisitionLine> = {
        id: 'line-1',
        submissionId,
        amountKes: 5000,
        purposeId: 'purpose-1',
        description: 'Original',
        schemeId: 1,
        firstDecision: LineDecision.APPROVED,
        firstDecisionBy: 'ceo-user',
        firstDecisionAt: new Date(),
        financeDecision: LineDecision.PENDING,
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        ...submission,
        lines: [approvedLine],
      });
      mockPrisma.requisitionLine.findMany.mockResolvedValue([approvedLine]);

      // Author changes the approved line
      const editData = {
        lines: [
          {
            id: 'line-1',
            amountKes: 6000, // Changed!
            purposeId: 'purpose-1',
            description: 'Original',
            schemeId: 1,
          },
        ],
      };

      await service.resubmitDeclinedLines(submissionId, editData, authorId, correlationId);

      // Should clear first approval
      expect(mockPrisma.requisitionLine.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'line-1' },
          data: expect.objectContaining({
            amountKes: 6000,
            firstDecision: LineDecision.PENDING,
            firstDecisionBy: null,
            firstDecisionAt: null,
          }),
        }),
      );
    });

    it('should keep decisions for lines not changed', async () => {
      const submissionId = 'submission-1';
      const authorId = 'author-1';
      const correlationId = 'req-001';

      const submission: Partial<RequisitionSubmission> = {
        id: submissionId,
        authorUserId: authorId,
        status: SubmissionStatus.PENDING_FINANCE,
      };

      const line1: Partial<RequisitionLine> = {
        id: 'line-1',
        submissionId,
        amountKes: 5000,
        purposeId: 'purpose-1',
        description: 'Line 1',
        schemeId: 1,
        firstDecision: LineDecision.APPROVED,
        firstDecisionBy: 'ceo-user',
        firstDecisionAt: new Date(),
        financeDecision: LineDecision.PENDING,
      };

      const line2: Partial<RequisitionLine> = {
        id: 'line-2',
        submissionId,
        amountKes: 3000,
        purposeId: 'purpose-2',
        description: 'Line 2',
        schemeId: 2,
        firstDecision: LineDecision.DECLINED,
        firstDeclineNote: 'Not needed',
        firstDecisionBy: 'ceo-user',
        firstDecisionAt: new Date(),
        financeDecision: LineDecision.PENDING,
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        ...submission,
        lines: [line1, line2],
      });
      mockPrisma.requisitionLine.findMany.mockResolvedValue([line1, line2]);

      // Author only edits line-2 (declined)
      const editData = {
        lines: [
          {
            id: 'line-2',
            amountKes: 3500, // Changed
            purposeId: 'purpose-2',
            description: 'Line 2 - better justification',
            schemeId: 2,
          },
        ],
      };

      await service.resubmitDeclinedLines(submissionId, editData, authorId, correlationId);

      // line-1 should not be touched (keep approval)
      expect(mockPrisma.requisitionLine.update).not.toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'line-1' },
        }),
      );

      // line-2 should be cleared
      expect(mockPrisma.requisitionLine.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'line-2' },
          data: expect.objectContaining({
            amountKes: 3500,
            firstDecision: LineDecision.PENDING,
          }),
        }),
      );
    });

    it('should detect line changes by comparing all fields', async () => {
      const submissionId = 'submission-1';
      const authorId = 'author-1';
      const correlationId = 'req-001';

      const submission: Partial<RequisitionSubmission> = {
        id: submissionId,
        authorUserId: authorId,
        status: SubmissionStatus.PENDING_FINANCE,
      };

      const approvedLine: Partial<RequisitionLine> = {
        id: 'line-1',
        submissionId,
        amountKes: 5000,
        purposeId: 'purpose-1',
        description: 'Original',
        schemeId: 1,
        firstDecision: LineDecision.APPROVED,
        firstDecisionBy: 'ceo-user',
        firstDecisionAt: new Date(),
        financeDecision: LineDecision.PENDING,
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        ...submission,
        lines: [approvedLine],
      });
      mockPrisma.requisitionLine.findMany.mockResolvedValue([approvedLine]);

      // Change only description
      const editData = {
        lines: [
          {
            id: 'line-1',
            amountKes: 5000, // Same
            purposeId: 'purpose-1', // Same
            description: 'Updated description', // Changed!
            schemeId: 1, // Same
          },
        ],
      };

      await service.resubmitDeclinedLines(submissionId, editData, authorId, correlationId);

      // Should clear approval because description changed
      expect(mockPrisma.requisitionLine.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'line-1' },
          data: expect.objectContaining({
            description: 'Updated description',
            firstDecision: LineDecision.PENDING,
          }),
        }),
      );
    });
  });
});
