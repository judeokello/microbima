import { Test, TestingModule } from '@nestjs/testing';
import { RequisitionPurposeService } from '../requisition-purpose.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { RequisitionActivityService } from '../requisition-activity.service';
import { ValidationException } from '../../../exceptions/validation.exception';
import { ErrorCodes } from '../../../enums/error-codes.enum';

describe('RequisitionPurposeService', () => {
  let service: RequisitionPurposeService;
  let prisma: any;
  let activityService: { logPurposeAdded: jest.Mock };

  beforeEach(async () => {
    const mockPrisma: any = {
      requisitionPurpose: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn((cb: any) => cb(mockPrisma)),
    };

    activityService = {
      logPurposeAdded: jest.fn().mockResolvedValue({}),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RequisitionPurposeService,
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

    service = module.get<RequisitionPurposeService>(RequisitionPurposeService);
    prisma = module.get(PrismaService);
  });

  describe('normalizePurposeName', () => {
    it('should trim and lowercase the purpose name', () => {
      expect(service.normalizePurposeName('  Travel Expenses  ')).toBe('travel expenses');
      expect(service.normalizePurposeName('OFFICE SUPPLIES')).toBe('office supplies');
      expect(service.normalizePurposeName('  Fuel  ')).toBe('fuel');
    });

    it('should handle empty strings after trim', () => {
      expect(service.normalizePurposeName('   ')).toBe('');
      expect(service.normalizePurposeName('')).toBe('');
    });
  });

  describe('createOrReusePurpose', () => {
    it('should refuse empty purpose names after trim', async () => {
      await expect(service.createOrReusePurpose('   ', 'user-123')).rejects.toThrow(
        ValidationException
      );

      try {
        await service.createOrReusePurpose('', 'user-123');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
        const ex = error as ValidationException;
        expect(ex.errorCode).toBe(ErrorCodes.VALIDATION_ERROR);
        expect(ex.errorDetails).toMatchObject({
          purpose: expect.stringContaining('cannot be empty'),
        });
      }
    });

    it('should reuse existing purpose with same normalized name (keep first spelling)', async () => {
      const existingPurpose = {
        id: 'purpose-uuid-1',
        name: 'Travel Expenses',
        nameNormalized: 'travel expenses',
        isActive: true,
        createdAt: new Date(),
        createdBy: 'user-old',
      };

      prisma.requisitionPurpose.findUnique.mockResolvedValue(existingPurpose);

      const result = await service.createOrReusePurpose('  TRAVEL EXPENSES  ', 'user-123');

      expect(result).toEqual(existingPurpose);
      expect(prisma.requisitionPurpose.findUnique).toHaveBeenCalledWith({
        where: { nameNormalized: 'travel expenses' },
      });
      expect(prisma.requisitionPurpose.create).not.toHaveBeenCalled();
    });

    it('should create new purpose when normalized name does not exist', async () => {
      const newPurpose = {
        id: 'purpose-uuid-2',
        name: 'Office Supplies',
        nameNormalized: 'office supplies',
        isActive: true,
        createdAt: new Date(),
        createdBy: 'user-123',
      };

      prisma.requisitionPurpose.findUnique.mockResolvedValue(null);
      prisma.requisitionPurpose.create.mockResolvedValue(newPurpose);

      const result = await service.createOrReusePurpose('Office Supplies', 'user-123', 'corr-1');

      expect(result).toEqual(newPurpose);
      expect(prisma.requisitionPurpose.findUnique).toHaveBeenCalledWith({
        where: { nameNormalized: 'office supplies' },
      });
      expect(prisma.requisitionPurpose.create).toHaveBeenCalledWith({
        data: {
          name: 'Office Supplies',
          nameNormalized: 'office supplies',
          isActive: true,
          createdBy: 'user-123',
        },
      });
      expect(activityService.logPurposeAdded).toHaveBeenCalledWith(
        newPurpose.id,
        newPurpose.name,
        'user-123',
        'corr-1',
        prisma,
      );
    });

    it('should preserve first spelling when duplicate submitted', async () => {
      const existingPurpose = {
        id: 'purpose-uuid-1',
        name: 'Fuel',
        nameNormalized: 'fuel',
        isActive: true,
        createdAt: new Date(),
        createdBy: 'user-old',
      };

      prisma.requisitionPurpose.findUnique.mockResolvedValue(existingPurpose);

      const result1 = await service.createOrReusePurpose('FUEL', 'user-123');
      const result2 = await service.createOrReusePurpose('fuel  ', 'user-456');
      const result3 = await service.createOrReusePurpose('  FuEl', 'user-789');

      expect(result1.name).toBe('Fuel'); // Original spelling preserved
      expect(result2.name).toBe('Fuel');
      expect(result3.name).toBe('Fuel');
      expect(prisma.requisitionPurpose.create).not.toHaveBeenCalled();
    });
  });

  describe('getActivePurposes', () => {
    it('should return only active purposes', async () => {
      const purposes = [
        {
          id: 'purpose-1',
          name: 'Travel',
          nameNormalized: 'travel',
          isActive: true,
          createdAt: new Date(),
          createdBy: 'user-1',
        },
        {
          id: 'purpose-2',
          name: 'Fuel',
          nameNormalized: 'fuel',
          isActive: true,
          createdAt: new Date(),
          createdBy: 'user-2',
        },
      ];

      prisma.requisitionPurpose.findMany.mockResolvedValue(purposes);

      const result = await service.getActivePurposes();

      expect(result).toEqual(purposes);
      expect(prisma.requisitionPurpose.findMany).toHaveBeenCalledWith({
        where: { isActive: true },
        orderBy: { name: 'asc' },
      });
    });
  });

  describe('deactivatePurpose', () => {
    it('should deactivate a purpose', async () => {
      const purpose = {
        id: 'purpose-1',
        name: 'Old Purpose',
        nameNormalized: 'old purpose',
        isActive: false,
        createdAt: new Date(),
        createdBy: 'user-1',
      };

      prisma.requisitionPurpose.update.mockResolvedValue(purpose);

      await service.deactivatePurpose('purpose-1');

      expect(prisma.requisitionPurpose.update).toHaveBeenCalledWith({
        where: { id: 'purpose-1' },
        data: { isActive: false },
      });
    });
  });
});
