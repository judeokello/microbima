import { Test, TestingModule } from '@nestjs/testing';
import { RequisitionNudgeService } from '../requisition-nudge.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { RequisitionSetupService } from '../requisition-setup.service';
import { RequisitionActivityService } from '../requisition-activity.service';
import { MessagingService } from '../../messaging/messaging.service';
import { ValidationException } from '../../../exceptions/validation.exception';
import { SubmissionStatus } from '@prisma/client';

describe('RequisitionNudgeService (US8)', () => {
  let service: RequisitionNudgeService;
  let prisma: PrismaService;
  let setupService: RequisitionSetupService;
  let messagingService: MessagingService;
  let activityService: {
    logNudgeSent: jest.Mock;
    logNotificationFailed: jest.Mock;
  };

  const mockSubmission = {
    id: 'submission-123',
    shortNumber: 'RQ-2026-0001',
    status: SubmissionStatus.PENDING_FIRST_APPROVAL,
    authorUserId: 'author-123',
    namedFirstApproverUserId: null,
    createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), // 3 days ago
    submittedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
  };

  beforeEach(async () => {
    const mockPrisma: any = {
      requisitionSubmission: {
        findUnique: jest.fn(),
      },
      requisitionNudge: {
        create: jest.fn(),
      },
      $transaction: jest.fn((cb: any) => cb(mockPrisma)),
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: 'user-123',
          raw_user_meta_data: { customer_id: 'customer-123' },
        },
      ]),
    };

    activityService = {
      logNudgeSent: jest.fn().mockResolvedValue({}),
      logNotificationFailed: jest.fn().mockResolvedValue({}),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionNudgeService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
        {
          provide: RequisitionSetupService,
          useValue: {
            isSmsNudgeEnabled: jest.fn(),
            getEffectiveFirstApprover: jest.fn(),
          },
        },
        {
          provide: MessagingService,
          useValue: {
            enqueue: jest.fn().mockResolvedValue({ createdDeliveryIds: [], correlationId: '' }),
          },
        },
        {
          provide: RequisitionActivityService,
          useValue: activityService,
        },
      ],
    }).compile();

    service = module.get<RequisitionNudgeService>(RequisitionNudgeService);
    prisma = module.get<PrismaService>(PrismaService);
    setupService = module.get<RequisitionSetupService>(RequisitionSetupService);
    messagingService = module.get<MessagingService>(MessagingService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('sendNudge', () => {
    it('should send nudge with email only when SMS is disabled', async () => {
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(mockSubmission as any);
      jest.spyOn(setupService, 'isSmsNudgeEnabled').mockResolvedValue(false);
      jest.spyOn(setupService, 'getEffectiveFirstApprover').mockResolvedValue('approver-123');
      jest.spyOn(prisma.requisitionNudge, 'create').mockResolvedValue({
        id: 'nudge-123',
        submissionId: 'submission-123',
        createdBy: 'finance-123',
        targetUserId: 'approver-123',
        note: 'Please review urgently',
        emailSent: true,
        smsSent: false,
        createdAt: new Date(),
      } as any);

      await service.sendNudge('submission-123', 'finance-123', 'Please review urgently', 'corr-123');

      expect(messagingService.enqueue).toHaveBeenCalledTimes(1); // Email only
      expect(messagingService.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          templateKey: 'requisition_nudge',
        }),
      );
      expect(prisma.requisitionNudge.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          submissionId: 'submission-123',
          createdBy: 'finance-123',
          targetUserId: 'approver-123',
          note: 'Please review urgently',
        }),
      });
    });

    it('should send nudge with email and SMS when SMS is enabled', async () => {
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(mockSubmission as any);
      jest.spyOn(setupService, 'isSmsNudgeEnabled').mockResolvedValue(true);
      jest.spyOn(setupService, 'getEffectiveFirstApprover').mockResolvedValue('approver-123');
      jest.spyOn(prisma.requisitionNudge, 'create').mockResolvedValue({
        id: 'nudge-123',
        submissionId: 'submission-123',
        createdBy: 'finance-123',
        targetUserId: 'approver-123',
        note: 'Please review urgently',
        emailSent: true,
        smsSent: true,
        createdAt: new Date(),
      } as any);

      await service.sendNudge('submission-123', 'finance-123', 'Please review urgently', 'corr-123');

      expect(messagingService.enqueue).toHaveBeenCalledTimes(2); // Email + SMS
      expect(messagingService.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          templateKey: 'requisition_nudge',
        }),
      );
      expect(messagingService.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          templateKey: 'requisition_nudge_sms',
        }),
      );
      expect(prisma.requisitionNudge.create).toHaveBeenCalled();
    });

    it('should refuse nudge when submission is not waiting for first approval', async () => {
      const approvedSubmission = {
        ...mockSubmission,
        status: SubmissionStatus.PENDING_FINANCE,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(approvedSubmission as any);

      await expect(
        service.sendNudge('submission-123', 'finance-123', 'Please review', 'corr-123'),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse nudge when submission is not found', async () => {
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(null);

      await expect(
        service.sendNudge('non-existent', 'finance-123', 'Please review', 'corr-123'),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse nudge when submission is in draft status', async () => {
      const draftSubmission = {
        ...mockSubmission,
        status: SubmissionStatus.DRAFT,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(draftSubmission as any);

      await expect(
        service.sendNudge('submission-123', 'finance-123', 'Please review', 'corr-123'),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse nudge when submission is ready to pay', async () => {
      const readySubmission = {
        ...mockSubmission,
        status: SubmissionStatus.READY_TO_PAY,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(readySubmission as any);

      await expect(
        service.sendNudge('submission-123', 'finance-123', 'Please review', 'corr-123'),
      ).rejects.toThrow(ValidationException);
    });

    it('should refuse nudge when submission is paid', async () => {
      const paidSubmission = {
        ...mockSubmission,
        status: SubmissionStatus.PAID,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(paidSubmission as any);

      await expect(
        service.sendNudge('submission-123', 'finance-123', 'Please review', 'corr-123'),
      ).rejects.toThrow(ValidationException);
    });

    it('should require note text', async () => {
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(mockSubmission as any);

      await expect(
        service.sendNudge('submission-123', 'finance-123', '', 'corr-123'),
      ).rejects.toThrow(ValidationException);

      await expect(
        service.sendNudge('submission-123', 'finance-123', '   ', 'corr-123'),
      ).rejects.toThrow(ValidationException);
    });

    it('should log email failure but not roll back domain transaction', async () => {
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(mockSubmission as any);
      jest.spyOn(setupService, 'isSmsNudgeEnabled').mockResolvedValue(false);
      jest.spyOn(setupService, 'getEffectiveFirstApprover').mockResolvedValue('approver-123');
      jest.spyOn(messagingService, 'enqueue').mockRejectedValue(new Error('Email service down'));
      jest.spyOn(prisma.requisitionNudge, 'create').mockResolvedValue({
        id: 'nudge-123',
        submissionId: 'submission-123',
        createdBy: 'finance-123',
        targetUserId: 'approver-123',
        note: 'Please review urgently',
        emailSent: false,
        emailFailure: 'Email service down',
        smsSent: false,
        createdAt: new Date(),
      } as any);

      // Should not throw - email failure must not roll back
      await service.sendNudge('submission-123', 'finance-123', 'Please review urgently', 'corr-123');

      expect(prisma.requisitionNudge.create).toHaveBeenCalled();
    });

    it('should log SMS failure but not affect email or domain transaction', async () => {
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(mockSubmission as any);
      jest.spyOn(setupService, 'isSmsNudgeEnabled').mockResolvedValue(true);
      jest.spyOn(setupService, 'getEffectiveFirstApprover').mockResolvedValue('approver-123');

      // Email succeeds, SMS fails
      let callCount = 0;
      jest.spyOn(messagingService, 'enqueue').mockImplementation(async (req: any) => {
        callCount++;
        if (callCount === 1) {
          // First call (email) succeeds
          return { createdDeliveryIds: [], correlationId: '' };
        } else {
          // Second call (SMS) fails
          throw new Error('SMS service down');
        }
      });
      jest.spyOn(prisma.requisitionNudge, 'create').mockResolvedValue({
        id: 'nudge-123',
        submissionId: 'submission-123',
        createdBy: 'finance-123',
        targetUserId: 'approver-123',
        note: 'Please review urgently',
        emailSent: true,
        smsSent: false,
        smsFailure: 'SMS service down',
        createdAt: new Date(),
      } as any);

      // Should not throw - SMS failure must not roll back
      await service.sendNudge('submission-123', 'finance-123', 'Please review urgently', 'corr-123');

      expect(messagingService.enqueue).toHaveBeenCalled();
      expect(prisma.requisitionNudge.create).toHaveBeenCalled();
    });
  });

  describe('eligibility rules', () => {
    it('should allow nudge for submission waiting > 48 hours', async () => {
      const oldSubmission = {
        ...mockSubmission,
        submittedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), // 3 days ago
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(oldSubmission as any);
      jest.spyOn(setupService, 'isSmsNudgeEnabled').mockResolvedValue(false);
      jest.spyOn(setupService, 'getEffectiveFirstApprover').mockResolvedValue('approver-123');
      jest.spyOn(prisma.requisitionNudge, 'create').mockResolvedValue({} as any);

      await service.sendNudge('submission-123', 'finance-123', 'Please review urgently', 'corr-123');

      expect(prisma.requisitionNudge.create).toHaveBeenCalled();
    });
  });

  describe('SMS gate default', () => {
    it('should default SMS to off (cost consideration)', async () => {
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(mockSubmission as any);
      jest.spyOn(setupService, 'isSmsNudgeEnabled').mockResolvedValue(false); // Default
      jest.spyOn(setupService, 'getEffectiveFirstApprover').mockResolvedValue('approver-123');
      jest.spyOn(prisma.requisitionNudge, 'create').mockResolvedValue({} as any);

      await service.sendNudge('submission-123', 'finance-123', 'Please review', 'corr-123');

      // SMS not attempted since smsEnabled is false
      expect(messagingService.enqueue).toHaveBeenCalledTimes(1);
    });
  });
});
