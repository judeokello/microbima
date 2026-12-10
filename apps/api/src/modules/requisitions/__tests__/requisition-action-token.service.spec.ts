import { Test, TestingModule } from '@nestjs/testing';
import { RequisitionActionTokenService } from '../requisition-action-token.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { SubmissionStatus, LineDecision } from '@prisma/client';

describe('RequisitionActionTokenService (US6)', () => {
  let service: RequisitionActionTokenService;
  let prisma: PrismaService;

  const mockSubmission = {
    id: 'submission-123',
    shortNumber: 'RQ-2026-0001',
    status: SubmissionStatus.PENDING_FIRST_APPROVAL,
    authorUserId: 'author-123',
    type: 'REQUISITION',
    namedFirstApproverUserId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    lines: [
      {
        id: 'line-1',
        submissionId: 'submission-123',
        amountKes: 5000,
        firstDecision: LineDecision.PENDING,
        financeDecision: LineDecision.PENDING,
      },
      {
        id: 'line-2',
        submissionId: 'submission-123',
        amountKes: 3000,
        firstDecision: LineDecision.PENDING,
        financeDecision: LineDecision.PENDING,
      },
    ],
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionActionTokenService,
        {
          provide: PrismaService,
          useValue: {
            requisitionActionToken: {
              create: jest.fn(),
              findUnique: jest.fn(),
              update: jest.fn(),
            },
            requisitionSubmission: {
              findUnique: jest.fn(),
            },
          },
        },
      ],
    }).compile();

    service = module.get<RequisitionActionTokenService>(RequisitionActionTokenService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('createActionToken', () => {
    it('should create an opaque one-time token for approve action', async () => {
      const mockToken = {
        id: 'token-123',
        token: 'opaque-token-abc123',
        submissionId: 'submission-123',
        action: 'APPROVE',
        targetUserId: 'approver-123',
        used: false,
        usedAt: null,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      };

      jest.spyOn(prisma.requisitionActionToken, 'create').mockResolvedValue(mockToken as any);

      const result = await service.createActionToken('submission-123', 'APPROVE', 'approver-123');

      expect(result).toBe('opaque-token-abc123');
      expect(prisma.requisitionActionToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          submissionId: 'submission-123',
          action: 'APPROVE',
          targetUserId: 'approver-123',
          used: false,
          expiresAt: expect.any(Date),
        }),
      });
    });

    it('should create an opaque one-time token for decline action', async () => {
      const mockToken = {
        id: 'token-456',
        token: 'opaque-token-def456',
        submissionId: 'submission-123',
        action: 'DECLINE',
        targetUserId: 'approver-123',
        used: false,
        usedAt: null,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      };

      jest.spyOn(prisma.requisitionActionToken, 'create').mockResolvedValue(mockToken as any);

      const result = await service.createActionToken('submission-123', 'DECLINE', 'approver-123');

      expect(result).toBe('opaque-token-def456');
      expect(prisma.requisitionActionToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          submissionId: 'submission-123',
          action: 'DECLINE',
          targetUserId: 'approver-123',
        }),
      });
    });
  });

  describe('validateToken', () => {
    it('should return token details for valid unused token', async () => {
      const mockToken = {
        id: 'token-123',
        token: 'valid-token',
        submissionId: 'submission-123',
        action: 'APPROVE',
        targetUserId: 'approver-123',
        used: false,
        usedAt: null,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      };

      jest.spyOn(prisma.requisitionActionToken, 'findUnique').mockResolvedValue(mockToken as any);
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(mockSubmission as any);

      const result = await service.validateToken('valid-token', 'approver-123');

      expect(result).toEqual({
        valid: true,
        submissionId: 'submission-123',
        action: 'APPROVE',
        submission: expect.objectContaining({
          id: 'submission-123',
          shortNumber: 'RQ-2026-0001',
        }),
      });
    });

    it('should return invalid for non-existent token', async () => {
      jest.spyOn(prisma.requisitionActionToken, 'findUnique').mockResolvedValue(null);

      const result = await service.validateToken('non-existent-token', 'approver-123');

      expect(result).toEqual({
        valid: false,
        error: 'Token not found or invalid',
      });
    });

    it('should return invalid for already used token', async () => {
      const mockToken = {
        id: 'token-123',
        token: 'used-token',
        submissionId: 'submission-123',
        action: 'APPROVE',
        targetUserId: 'approver-123',
        used: true,
        usedAt: new Date(),
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      };

      jest.spyOn(prisma.requisitionActionToken, 'findUnique').mockResolvedValue(mockToken as any);

      const result = await service.validateToken('used-token', 'approver-123');

      expect(result).toEqual({
        valid: false,
        error: 'This link has already been used',
      });
    });

    it('should return invalid for expired token', async () => {
      const mockToken = {
        id: 'token-123',
        token: 'expired-token',
        submissionId: 'submission-123',
        action: 'APPROVE',
        targetUserId: 'approver-123',
        used: false,
        usedAt: null,
        createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
        expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      };

      jest.spyOn(prisma.requisitionActionToken, 'findUnique').mockResolvedValue(mockToken as any);

      const result = await service.validateToken('expired-token', 'approver-123');

      expect(result).toEqual({
        valid: false,
        error: 'This link has expired',
      });
    });

    it('should return invalid when user does not match target', async () => {
      const mockToken = {
        id: 'token-123',
        token: 'valid-token',
        submissionId: 'submission-123',
        action: 'APPROVE',
        targetUserId: 'approver-123',
        used: false,
        usedAt: null,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      };

      jest.spyOn(prisma.requisitionActionToken, 'findUnique').mockResolvedValue(mockToken as any);

      const result = await service.validateToken('valid-token', 'different-user');

      expect(result).toEqual({
        valid: false,
        error: 'You are not authorized to use this link',
      });
    });

    it('should return invalid when submission was withdrawn', async () => {
      const mockToken = {
        id: 'token-123',
        token: 'valid-token',
        submissionId: 'submission-123',
        action: 'APPROVE',
        targetUserId: 'approver-123',
        used: false,
        usedAt: null,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      };

      const withdrawnSubmission = {
        ...mockSubmission,
        status: SubmissionStatus.DRAFT,
      };

      jest.spyOn(prisma.requisitionActionToken, 'findUnique').mockResolvedValue(mockToken as any);
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(withdrawnSubmission as any);

      const result = await service.validateToken('valid-token', 'approver-123');

      expect(result).toEqual({
        valid: false,
        error: 'This submission has been withdrawn',
      });
    });
  });

  describe('markTokenUsed', () => {
    it('should mark token as used', async () => {
      const mockToken = {
        id: 'token-123',
        token: 'valid-token',
        submissionId: 'submission-123',
        action: 'APPROVE',
        targetUserId: 'approver-123',
        used: true,
        usedAt: new Date(),
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      };

      jest.spyOn(prisma.requisitionActionToken, 'update').mockResolvedValue(mockToken as any);

      await service.markTokenUsed('valid-token');

      expect(prisma.requisitionActionToken.update).toHaveBeenCalledWith({
        where: { token: 'valid-token' },
        data: {
          used: true,
          usedAt: expect.any(Date),
        },
      });
    });
  });

  describe('GET no-op requirement', () => {
    it('validate token should not mutate anything (GET no-op)', async () => {
      const mockToken = {
        id: 'token-123',
        token: 'valid-token',
        submissionId: 'submission-123',
        action: 'APPROVE',
        targetUserId: 'approver-123',
        used: false,
        usedAt: null,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      };

      jest.spyOn(prisma.requisitionActionToken, 'findUnique').mockResolvedValue(mockToken as any);
      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(mockSubmission as any);
      jest.spyOn(prisma.requisitionActionToken, 'update');

      await service.validateToken('valid-token', 'approver-123');

      // Validate should NOT call update - it's a read-only operation
      expect(prisma.requisitionActionToken.update).not.toHaveBeenCalled();
    });
  });

  describe('stale token after withdraw', () => {
    it('should mark token as stale when submission is withdrawn', async () => {
      const mockToken = {
        id: 'token-123',
        token: 'valid-token',
        submissionId: 'submission-123',
        action: 'APPROVE',
        targetUserId: 'approver-123',
        used: false,
        usedAt: null,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      };

      jest.spyOn(prisma.requisitionActionToken, 'findUnique').mockResolvedValue(mockToken as any);

      const withdrawnSubmission = {
        ...mockSubmission,
        status: SubmissionStatus.DRAFT,
      };

      jest.spyOn(prisma.requisitionSubmission, 'findUnique').mockResolvedValue(withdrawnSubmission as any);

      const result = await service.validateToken('valid-token', 'approver-123');

      expect(result.valid).toBe(false);
      expect(result.error).toContain('withdrawn');
    });
  });
});
