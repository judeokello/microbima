import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../../prisma/prisma.service';
import { RequisitionApprovalService } from '../requisition-approval.service';
import { RequisitionActivityService } from '../requisition-activity.service';
import { RequisitionSetupService } from '../requisition-setup.service';
import { RequisitionNotifyService } from '../requisition-notify.service';
import { ValidationException } from '../../../exceptions/validation.exception';
import {
  SubmissionStatus,
  LineDecision,
} from '@prisma/client';

/**
 * T032: Tests for first/finance decisions, decline notes, self-approval refuse, first-wins concurrency
 */
describe('RequisitionApprovalService', () => {
  let service: RequisitionApprovalService;

  const mockPrisma: any = {
    requisitionSubmission: {
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    requisitionLine: {
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    approvalSetup: {
      findFirst: jest.fn(),
    },
    $transaction: jest.fn(async (callback: any) => callback(mockPrisma)),
  };

  const mockActivityService = {
    logLineDecided: jest.fn().mockResolvedValue({}),
  };

  const mockSetupService = {
    getEffectiveFirstApprover: jest.fn(),
    getEffectiveFinanceApprover: jest.fn(),
    getFinanceUserId: jest.fn().mockResolvedValue('finance-user'),
    getCeoUserId: jest.fn().mockResolvedValue('ceo-user'),
    isFinanceStandIn: jest.fn(),
    isCeoOwnApprover: jest.fn(),
    isFinanceOwnApprover: jest.fn(),
    getSetup: jest.fn().mockResolvedValue({
      financeStandInUserId: null,
      ceoOwnFirstApproverUserId: null,
      financeOwnSecondApproverUserId: null,
      ceoUnavailable: false,
    }),
  };

  const mockNotifyService = {
    notifySubmitted: jest.fn().mockResolvedValue(undefined),
    notifyFirstApproverDecisionNeeded: jest.fn().mockResolvedValue(undefined),
    notifyFirstDecisionsMade: jest.fn().mockResolvedValue(undefined),
    notifyFinanceDecisionNeeded: jest.fn().mockResolvedValue(undefined),
    notifyFinanceDecisionsMade: jest.fn().mockResolvedValue(undefined),
    notifyReadyToPay: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.requisitionLine.update.mockResolvedValue({});
    mockPrisma.requisitionSubmission.update.mockResolvedValue({});
    mockPrisma.$transaction.mockImplementation(async (callback: any) => callback(mockPrisma));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionApprovalService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RequisitionActivityService, useValue: mockActivityService },
        { provide: RequisitionSetupService, useValue: mockSetupService },
        { provide: RequisitionNotifyService, useValue: mockNotifyService },
      ],
    }).compile();

    service = module.get<RequisitionApprovalService>(RequisitionApprovalService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  async function expectDetailsMatch(
    promise: Promise<unknown>,
    pattern: RegExp,
  ): Promise<void> {
    try {
      await promise;
      throw new Error('Expected promise to reject');
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationException);
      const details = Object.values((error as ValidationException).errorDetails ?? {}).join(' ');
      expect(details).toMatch(pattern);
    }
  }

  describe('First Approver Decisions (FR-012)', () => {
    it('should allow first approver to approve lines', async () => {
      const submissionId = 'submission-1';
      const approverId = 'ceo-user';
      const correlationId = 'req-001';

      const line = {
        id: 'line-1',
        submissionId,
        amountKes: 5000,
        firstDecision: LineDecision.PENDING,
        financeDecision: LineDecision.PENDING,
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        id: submissionId,
        authorUserId: 'author-1',
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        lines: [line],
      });
      mockPrisma.requisitionLine.count.mockResolvedValue(0);
      mockSetupService.getEffectiveFirstApprover.mockResolvedValue(approverId);

      await expect(
        service.confirmFirstDecisions(
          submissionId,
          approverId,
          [{ lineId: 'line-1', decision: LineDecision.APPROVED }],
          correlationId,
        ),
      ).resolves.not.toThrow();

      expect(mockPrisma.requisitionLine.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'line-1' },
          data: expect.objectContaining({
            firstDecision: LineDecision.APPROVED,
            firstDecisionBy: approverId,
            firstDecisionAt: expect.any(Date),
          }),
        }),
      );
    });

    it('should require decline note when declining', async () => {
      const submissionId = 'submission-1';
      const approverId = 'ceo-user';

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        id: submissionId,
        authorUserId: 'author-1',
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        lines: [
          {
            id: 'line-1',
            firstDecision: LineDecision.PENDING,
            financeDecision: LineDecision.PENDING,
          },
        ],
      });
      mockSetupService.getEffectiveFirstApprover.mockResolvedValue(approverId);

      await expectDetailsMatch(
        service.confirmFirstDecisions(
          submissionId,
          approverId,
          [{ lineId: 'line-1', decision: LineDecision.DECLINED, declineNote: undefined }],
          'req-001',
        ),
        /decline note/i,
      );
    });

    it('should refuse self-approval (FR-014)', async () => {
      const authorId = 'author-1';

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        id: 'submission-1',
        authorUserId: authorId,
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        lines: [{ id: 'line-1', firstDecision: LineDecision.PENDING }],
      });
      mockSetupService.getEffectiveFirstApprover.mockResolvedValue(authorId);

      await expect(
        service.confirmFirstDecisions(
          'submission-1',
          authorId,
          [{ lineId: 'line-1', decision: LineDecision.APPROVED }],
          'req-001',
        ),
      ).rejects.toThrow(/cannot approve.*own/i);
    });

    it('should enforce first-wins concurrency when CEO and named approver decide same line (FR-027)', async () => {
      const namedApproverId = 'named-approver';
      const ceoUserId = 'ceo-user';

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        id: 'submission-1',
        authorUserId: 'author-1',
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        namedFirstApproverUserId: namedApproverId,
        lines: [
          {
            id: 'line-1',
            firstDecision: LineDecision.APPROVED,
            firstDecisionBy: namedApproverId,
            financeDecision: LineDecision.PENDING,
          },
        ],
      });
      mockSetupService.getEffectiveFirstApprover.mockResolvedValue(ceoUserId);

      await expectDetailsMatch(
        service.confirmFirstDecisions(
          'submission-1',
          ceoUserId,
          [{ lineId: 'line-1', decision: LineDecision.DECLINED, declineNote: 'Too expensive' }],
          'req-001',
        ),
        /already decided/i,
      );
    });

    it('should move approved lines to finance stage', async () => {
      const approverId = 'ceo-user';
      const line1 = {
        id: 'line-1',
        firstDecision: LineDecision.PENDING,
        financeDecision: LineDecision.PENDING,
      };
      const line2 = {
        id: 'line-2',
        firstDecision: LineDecision.PENDING,
        financeDecision: LineDecision.PENDING,
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        id: 'submission-1',
        authorUserId: 'author-1',
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        lines: [line1, line2],
      });
      mockPrisma.requisitionLine.count
        .mockResolvedValueOnce(0) // pendingFirst
        .mockResolvedValueOnce(2); // approvedFirst
      mockSetupService.getEffectiveFirstApprover.mockResolvedValue(approverId);

      await service.confirmFirstDecisions(
        'submission-1',
        approverId,
        [
          { lineId: 'line-1', decision: LineDecision.APPROVED },
          { lineId: 'line-2', decision: LineDecision.APPROVED },
        ],
        'req-001',
      );

      expect(mockPrisma.requisitionSubmission.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: SubmissionStatus.PENDING_FINANCE,
            firstApprovalCompletedAt: expect.any(Date),
          }),
        }),
      );
    });

    it('should move to PENDING_FINANCE when all first decisions done even if some declined', async () => {
      const approverId = 'ceo-user';
      const line1 = {
        id: 'line-1',
        firstDecision: LineDecision.PENDING,
        financeDecision: LineDecision.PENDING,
      };
      const line2 = {
        id: 'line-2',
        firstDecision: LineDecision.PENDING,
        financeDecision: LineDecision.PENDING,
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        id: 'submission-1',
        authorUserId: 'author-1',
        status: SubmissionStatus.PENDING_FIRST_APPROVAL,
        lines: [line1, line2],
      });
      // After updates: 0 pending first, ≥1 approved → PENDING_FINANCE (approved lines advance)
      mockPrisma.requisitionLine.count
        .mockResolvedValueOnce(0) // pendingFirst
        .mockResolvedValueOnce(1); // approvedFirst
      mockSetupService.getEffectiveFirstApprover.mockResolvedValue(approverId);

      await service.confirmFirstDecisions(
        'submission-1',
        approverId,
        [
          { lineId: 'line-1', decision: LineDecision.APPROVED },
          { lineId: 'line-2', decision: LineDecision.DECLINED, declineNote: 'Not justified' },
        ],
        'req-001',
      );

      expect(mockPrisma.requisitionSubmission.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: SubmissionStatus.PENDING_FINANCE,
          }),
        }),
      );
    });
  });

  describe('Finance Decisions (FR-012)', () => {
    it('should allow finance to approve lines', async () => {
      const financeUserId = 'finance-user';
      const line = {
        id: 'line-1',
        firstDecision: LineDecision.APPROVED,
        financeDecision: LineDecision.PENDING,
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        id: 'submission-1',
        authorUserId: 'author-1',
        status: SubmissionStatus.PENDING_FINANCE,
        lines: [line],
      });
      mockPrisma.requisitionLine.count.mockResolvedValue(0);
      mockSetupService.getEffectiveFinanceApprover.mockResolvedValue(financeUserId);
      mockSetupService.isFinanceStandIn.mockResolvedValue(false);

      await expect(
        service.confirmFinanceDecisions(
          'submission-1',
          financeUserId,
          [{ lineId: 'line-1', decision: LineDecision.APPROVED }],
          'req-001',
        ),
      ).resolves.not.toThrow();

      expect(mockPrisma.requisitionLine.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'line-1' },
          data: expect.objectContaining({
            financeDecision: LineDecision.APPROVED,
            financeDecisionBy: financeUserId,
            financeDecisionAt: expect.any(Date),
          }),
        }),
      );
    });

    it('should enforce first-wins when finance and stand-in decide same line (FR-027)', async () => {
      const financeUserId = 'finance-user';
      const standInUserId = 'stand-in-user';
      const line = {
        id: 'line-1',
        firstDecision: LineDecision.APPROVED,
        financeDecision: LineDecision.APPROVED,
        financeDecisionBy: standInUserId,
        financeDecisionAt: new Date(),
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        id: 'submission-1',
        authorUserId: 'author-1',
        status: SubmissionStatus.PENDING_FINANCE,
        lines: [line],
      });
      mockSetupService.getEffectiveFinanceApprover.mockResolvedValue(financeUserId);
      mockSetupService.isFinanceStandIn.mockResolvedValue(false);

      await expectDetailsMatch(
        service.confirmFinanceDecisions(
          'submission-1',
          financeUserId,
          [{ lineId: 'line-1', decision: LineDecision.DECLINED, declineNote: 'Changed mind' }],
          'req-001',
        ),
        /already decided/i,
      );
    });

    it('should mark submission ready to pay when all lines finance-approved', async () => {
      const financeUserId = 'finance-user';
      const line = {
        id: 'line-1',
        firstDecision: LineDecision.APPROVED,
        financeDecision: LineDecision.PENDING,
      };

      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue({
        id: 'submission-1',
        authorUserId: 'author-1',
        status: SubmissionStatus.PENDING_FINANCE,
        lines: [line],
      });
      mockPrisma.requisitionLine.count
        .mockResolvedValueOnce(0) // pendingFinance
        .mockResolvedValueOnce(1) // approvedFinance
        .mockResolvedValueOnce(0); // pendingFirst
      mockSetupService.getEffectiveFinanceApprover.mockResolvedValue(financeUserId);
      mockSetupService.isFinanceStandIn.mockResolvedValue(false);

      await service.confirmFinanceDecisions(
        'submission-1',
        financeUserId,
        [{ lineId: 'line-1', decision: LineDecision.APPROVED }],
        'req-001',
      );

      expect(mockPrisma.requisitionSubmission.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: SubmissionStatus.READY_TO_PAY,
            financeApprovalCompletedAt: expect.any(Date),
          }),
        }),
      );
    });
  });
});
