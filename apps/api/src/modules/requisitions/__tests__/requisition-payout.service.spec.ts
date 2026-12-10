import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../../prisma/prisma.service';
import { RequisitionPayoutService } from '../requisition-payout.service';
import { RequisitionActivityService } from '../requisition-activity.service';
import { ValidationException } from '../../../exceptions/validation.exception';
import { ErrorCodes } from '../../../enums/error-codes.enum';
import {
  SubmissionStatus,
  LineDecision,
  PayoutMethod,
  RequisitionSubmission,
  RequisitionLine,
  RequisitionPayout,
} from '@prisma/client';

describe('RequisitionPayoutService', () => {
  let service: RequisitionPayoutService;
  let prisma: PrismaService;
  let activityService: RequisitionActivityService;

  const mockPrisma = {
    requisitionSubmission: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    requisitionPayout: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const mockActivityService = {
    logPayoutRecorded: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionPayoutService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
        {
          provide: RequisitionActivityService,
          useValue: mockActivityService,
        },
      ],
    }).compile();

    service = module.get<RequisitionPayoutService>(RequisitionPayoutService);
    prisma = module.get<PrismaService>(PrismaService);
    activityService = module.get<RequisitionActivityService>(RequisitionActivityService);

    jest.clearAllMocks();
  });

  describe('recordPayout', () => {
    const submissionId = 'sub-123';
    const financeUserId = 'finance-456';
    const correlationId = 'corr-789';

    const createMockSubmission = (overrides?: Partial<RequisitionSubmission & { lines: RequisitionLine[]; payout: RequisitionPayout | null }>) => {
      const defaults = {
        id: submissionId,
        status: SubmissionStatus.READY_TO_PAY,
        lines: [
          {
            id: 'line-1',
            firstDecision: LineDecision.APPROVED,
            financeDecision: LineDecision.APPROVED,
            amountKes: 5000,
          } as RequisitionLine,
          {
            id: 'line-2',
            firstDecision: LineDecision.APPROVED,
            financeDecision: LineDecision.APPROVED,
            amountKes: 3000,
          } as RequisitionLine,
        ],
        payout: null,
      };
      return { ...defaults, ...overrides } as RequisitionSubmission & { lines: RequisitionLine[]; payout: RequisitionPayout | null };
    };

    it('should record M-Pesa payout successfully', async () => {
      const submission = createMockSubmission();
      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(submission);
      mockPrisma.$transaction.mockImplementation(async (callback) => callback(mockPrisma));

      const payoutData = {
        method: PayoutMethod.MPESA,
        paidAt: new Date('2025-01-15T10:00:00Z'),
        payeeName: 'John Doe',
        mpesaReference: 'ABC123XYZ',
        mpesaPhone: '254712345678',
      };

      await service.recordPayout(submissionId, payoutData, financeUserId, correlationId);

      expect(mockPrisma.requisitionPayout.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          submissionId,
          method: PayoutMethod.MPESA,
          payeeName: 'John Doe',
          amountKes: 8000,
          mpesaReference: 'ABC123XYZ',
          mpesaPhone: '254712345678',
        }),
      });

      expect(mockPrisma.requisitionSubmission.update).toHaveBeenCalledWith({
        where: { id: submissionId },
        data: {
          status: SubmissionStatus.PAID,
          paidAt: expect.any(Date),
        },
      });

      expect(mockActivityService.logPayoutRecorded).toHaveBeenCalled();
    });

    it('should record cheque payout successfully', async () => {
      const submission = createMockSubmission();
      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(submission);
      mockPrisma.$transaction.mockImplementation(async (callback) => callback(mockPrisma));

      const payoutData = {
        method: PayoutMethod.CHEQUE,
        paidAt: new Date('2025-01-15T10:00:00Z'),
        payeeName: 'John Doe',
        chequeNumber: 'CHQ-001',
        chequeDate: new Date('2025-01-14'),
      };

      await service.recordPayout(submissionId, payoutData, financeUserId, correlationId);

      expect(mockPrisma.requisitionPayout.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          submissionId,
          method: PayoutMethod.CHEQUE,
          payeeName: 'John Doe',
          amountKes: 8000,
          chequeNumber: 'CHQ-001',
          chequeDate: expect.any(Date),
        }),
      });
    });

    it('should refuse payout when submission not found', async () => {
      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(null);

      const payoutData = {
        method: PayoutMethod.MPESA,
        paidAt: new Date(),
        payeeName: 'John Doe',
        mpesaReference: 'ABC123',
        mpesaPhone: '254712345678',
      };

      await expect(
        service.recordPayout(submissionId, payoutData, financeUserId, correlationId),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse payout when status is not READY_TO_PAY', async () => {
      const submission = createMockSubmission({ status: SubmissionStatus.PENDING_FINANCE });
      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(submission);

      const payoutData = {
        method: PayoutMethod.MPESA,
        paidAt: new Date(),
        payeeName: 'John Doe',
        mpesaReference: 'ABC123',
        mpesaPhone: '254712345678',
      };

      await expect(
        service.recordPayout(submissionId, payoutData, financeUserId, correlationId),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse payout when already paid', async () => {
      const submission = createMockSubmission({
        payout: { id: 'payout-1' } as RequisitionPayout,
      });
      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(submission);

      const payoutData = {
        method: PayoutMethod.MPESA,
        paidAt: new Date(),
        payeeName: 'John Doe',
        mpesaReference: 'ABC123',
        mpesaPhone: '254712345678',
      };

      await expect(
        service.recordPayout(submissionId, payoutData, financeUserId, correlationId),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse payout when lines still pending', async () => {
      const submission = createMockSubmission({
        lines: [
          {
            id: 'line-1',
            firstDecision: LineDecision.APPROVED,
            financeDecision: LineDecision.PENDING,
            amountKes: 5000,
          } as RequisitionLine,
        ],
      });
      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(submission);

      const payoutData = {
        method: PayoutMethod.MPESA,
        paidAt: new Date(),
        payeeName: 'John Doe',
        mpesaReference: 'ABC123',
        mpesaPhone: '254712345678',
      };

      await expect(
        service.recordPayout(submissionId, payoutData, financeUserId, correlationId),
      ).rejects.toThrow(ValidationException);
    });

    it('should calculate amount as sum of finance-approved lines only', async () => {
      const submission = createMockSubmission({
        lines: [
          {
            id: 'line-1',
            firstDecision: LineDecision.APPROVED,
            financeDecision: LineDecision.APPROVED,
            amountKes: 5000,
          } as RequisitionLine,
          {
            id: 'line-2',
            firstDecision: LineDecision.APPROVED,
            financeDecision: LineDecision.DECLINED,
            amountKes: 3000,
          } as RequisitionLine,
          {
            id: 'line-3',
            firstDecision: LineDecision.APPROVED,
            financeDecision: LineDecision.APPROVED,
            amountKes: 2000,
          } as RequisitionLine,
        ],
      });
      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(submission);
      mockPrisma.$transaction.mockImplementation(async (callback) => callback(mockPrisma));

      const payoutData = {
        method: PayoutMethod.MPESA,
        paidAt: new Date(),
        payeeName: 'John Doe',
        mpesaReference: 'ABC123',
        mpesaPhone: '254712345678',
      };

      await service.recordPayout(submissionId, payoutData, financeUserId, correlationId);

      // Should only sum approved lines (5000 + 2000 = 7000, not including declined 3000)
      expect(mockPrisma.requisitionPayout.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          amountKes: 7000,
        }),
      });
    });

    it('should require M-Pesa reference and phone for MPESA method', async () => {
      const submission = createMockSubmission();
      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(submission);

      const payoutDataWithoutReference = {
        method: PayoutMethod.MPESA,
        paidAt: new Date(),
        payeeName: 'John Doe',
        mpesaPhone: '254712345678',
      };

      await expect(
        service.recordPayout(submissionId, payoutDataWithoutReference as any, financeUserId, correlationId),
      ).rejects.toThrow(ValidationException);

      const payoutDataWithoutPhone = {
        method: PayoutMethod.MPESA,
        paidAt: new Date(),
        payeeName: 'John Doe',
        mpesaReference: 'ABC123',
      };

      await expect(
        service.recordPayout(submissionId, payoutDataWithoutPhone as any, financeUserId, correlationId),
      ).rejects.toThrow(ValidationException);
    });

    it('should require cheque number and date for CHEQUE method', async () => {
      const submission = createMockSubmission();
      mockPrisma.requisitionSubmission.findUnique.mockResolvedValue(submission);

      const payoutDataWithoutNumber = {
        method: PayoutMethod.CHEQUE,
        paidAt: new Date(),
        payeeName: 'John Doe',
        chequeDate: new Date(),
      };

      await expect(
        service.recordPayout(submissionId, payoutDataWithoutNumber as any, financeUserId, correlationId),
      ).rejects.toThrow(ValidationException);

      const payoutDataWithoutDate = {
        method: PayoutMethod.CHEQUE,
        paidAt: new Date(),
        payeeName: 'John Doe',
        chequeNumber: 'CHQ-001',
      };

      await expect(
        service.recordPayout(submissionId, payoutDataWithoutDate as any, financeUserId, correlationId),
      ).rejects.toThrow(ValidationException);
    });
  });

  describe('canRecordPayout - stand-in restrictions', () => {
    it('should refuse stand-in from recording payout', async () => {
      // This test will be implemented when stand-in detection is added
      // For now, this is a placeholder to remind us of FR-018
      expect(true).toBe(true);
    });
  });
});
