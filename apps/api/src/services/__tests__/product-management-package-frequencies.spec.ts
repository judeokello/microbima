/// <reference types="jest" />
import { PaymentFrequency } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { ProductManagementService } from '../product-management.service';
import { PrismaService } from '../../prisma/prisma.service';
import { PaymentAccountNumberService } from '../payment-account-number.service';
import { SupabaseService } from '../supabase.service';
import { ValidationException } from '../../exceptions/validation.exception';

describe('ProductManagementService - package slug & payment frequencies', () => {
  const prismaMock = {
    package: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
    },
    scheme: {
      findFirst: jest.fn(),
    },
    packagePaymentFrequency: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
      findUnique: jest.fn(),
    },
    policyNumberSequence: {
      create: jest.fn(),
    },
    packageSchemeCustomer: {
      count: jest.fn().mockResolvedValue(0),
    },
    $transaction: jest.fn(),
  };

  const paymentAccountNumberServiceMock = {
    generateForScheme: jest.fn(),
  };

  const supabaseServiceMock = {
    getUserDisplayName: jest.fn(),
  };

  const service = new ProductManagementService(
    prismaMock as unknown as PrismaService,
    paymentAccountNumberServiceMock as unknown as PaymentAccountNumberService,
    supabaseServiceMock as unknown as SupabaseService
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('createPackage validation', () => {
    it('rejects missing payment frequencies', async () => {
      await expect(
        service.createPackage(
          {
            name: 'MfanisiBoda',
            slug: 'mfanisi-boda',
            description: 'Boda product',
            maximumFamilySize: 8,
            paymentFrequencies: [],
            policyNumberCode: 'BODA',
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('rejects CUSTOM frequency on package create', async () => {
      await expect(
        service.createPackage(
          {
            name: 'MfanisiBoda',
            slug: 'mfanisi-boda',
            description: 'Boda product',
            maximumFamilySize: 8,
            paymentFrequencies: [
              { frequency: PaymentFrequency.CUSTOM, installmentCount: 10 },
            ],
            policyNumberCode: 'BODA',
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('rejects invalid slug format', async () => {
      await expect(
        service.createPackage(
          {
            name: 'MfanisiBoda',
            slug: 'Mfanisi_Boda',
            description: 'Boda product',
            maximumFamilySize: 8,
            paymentFrequencies: [
              { frequency: PaymentFrequency.DAILY, installmentCount: 313 },
            ],
            policyNumberCode: 'BODA',
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('rejects out-of-range weekly installment count', async () => {
      await expect(
        service.createPackage(
          {
            name: 'MfanisiBoda',
            slug: 'mfanisi-boda',
            description: 'Boda product',
            maximumFamilySize: 8,
            paymentFrequencies: [
              { frequency: PaymentFrequency.WEEKLY, installmentCount: 53 },
            ],
            policyNumberCode: 'BODA',
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('rejects duplicate slug', async () => {
      prismaMock.package.findFirst
        .mockResolvedValueOnce(null) // name check
        .mockResolvedValueOnce({ id: 99 }); // slug conflict

      await expect(
        service.createPackage(
          {
            name: 'MfanisiBoda',
            slug: 'mfanisi-boda',
            description: 'Boda product',
            maximumFamilySize: 8,
            paymentFrequencies: [
              { frequency: PaymentFrequency.DAILY, installmentCount: 313 },
            ],
            policyNumberCode: 'BODA',
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('maps primary-key unique conflicts to package field (not name)', async () => {
      prismaMock.package.findFirst.mockResolvedValue(null);
      const pkConflict = new PrismaClientKnownRequestError(
        'Unique constraint failed on the fields: (`id`)',
        { code: 'P2002', clientVersion: '6.19.0', meta: { target: ['id'] } }
      );
      prismaMock.$transaction.mockRejectedValue(pkConflict);

      await expect(
        service.createPackage(
          {
            name: 'MfanisiBoda',
            slug: 'mfanisi-boda',
            description: 'Boda product',
            maximumFamilySize: 8,
            underwriterId: 1,
            paymentFrequencies: [
              { frequency: PaymentFrequency.DAILY, installmentCount: 313 },
            ],
            policyNumberCode: 'BODA',
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toMatchObject({
        errorDetails: {
          package: 'A package with this id already exists',
        },
      });
    });

    it('creates package with slug and frequency rows', async () => {
      prismaMock.package.findFirst.mockResolvedValue(null);

      const createdPkg = {
        id: 10,
        name: 'MfanisiBoda',
        slug: 'mfanisi-boda',
        description: 'Boda product',
        underwriterId: 1,
        underwriter: { id: 1, name: 'UW' },
        parentsSupported: false,
        maximumFamilySize: 8,
        logoPath: null,
        policyNumberFormat: 'MP/BODA/{auto-increasing-policy-number}',
        memberNumberFormat: 'BODA{auto-increasing-policy-number}-{auto-increasing-member-number}',
        createdBy: 'user-1',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        packagePaymentFrequencies: [
          { frequency: PaymentFrequency.DAILY, installmentCount: 313 },
          { frequency: PaymentFrequency.WEEKLY, installmentCount: 52 },
        ],
      };

      prismaMock.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          package: {
            create: jest.fn().mockResolvedValue(createdPkg),
            findUniqueOrThrow: jest.fn().mockResolvedValue(createdPkg),
          },
          packagePaymentFrequency: {
            deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
            createMany: jest.fn().mockResolvedValue({ count: 2 }),
          },
          packagePricingCategory: {
            create: jest.fn().mockResolvedValue({ id: 1, key: 'member_only' }),
          },
          policyNumberSequence: {
            create: jest.fn().mockResolvedValue({ packageId: 10, lastSequence: 0 }),
          },
        };
        return fn(tx);
      });

      const result = await service.createPackage(
        {
          name: 'MfanisiBoda',
          slug: 'MFANISI-BODA',
          description: 'Boda product',
            maximumFamilySize: 8,
          underwriterId: 1,
          paymentFrequencies: [
            { frequency: PaymentFrequency.DAILY, installmentCount: 313 },
            { frequency: PaymentFrequency.WEEKLY, installmentCount: 52 },
          ],
          policyNumberCode: 'BODA',
        },
        'user-1',
        'corr-1'
      );

      expect(result.slug).toBe('mfanisi-boda');
      expect(result.policyNumberCode).toBe('BODA');
      expect(result.policyNumberFormat).toBe(
        'MP/BODA/{auto-increasing-policy-number}'
      );
      expect(result.paymentFrequencies).toEqual([
        { frequency: PaymentFrequency.DAILY, installmentCount: 313 },
        { frequency: PaymentFrequency.WEEKLY, installmentCount: 52 },
      ]);
    });

    it('rejects a 1-character product number code', async () => {
      prismaMock.package.findFirst.mockResolvedValue(null);

      await expect(
        service.createPackage(
          {
            name: 'Short Code',
            slug: 'short-code',
            description: 'Invalid code',
            maximumFamilySize: 8,
            underwriterId: 1,
            paymentFrequencies: [
              { frequency: PaymentFrequency.WEEKLY, installmentCount: 52 },
            ],
            policyNumberCode: 'A',
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toMatchObject({
        errorDetails: {
          policyNumberCode: 'Policy number format must be 2–5 letters or numbers',
        },
      });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a product number already used by another package', async () => {
      prismaMock.package.findFirst.mockImplementation(
        (args: { where?: { OR?: unknown; slug?: string } }) => {
          if (args?.where?.OR) {
            return Promise.resolve({ id: 99 });
          }
          return Promise.resolve(null);
        }
      );

      await expect(
        service.createPackage(
          {
            name: 'Duplicate Code',
            slug: 'duplicate-code',
            description: 'Taken code',
            maximumFamilySize: 8,
            underwriterId: 1,
            paymentFrequencies: [
              { frequency: PaymentFrequency.WEEKLY, installmentCount: 52 },
            ],
            policyNumberCode: 'MFG',
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toMatchObject({
        errorDetails: {
          policyNumberCode:
            'This product number has already been used for another package',
        },
      });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('updatePackage validation', () => {
    it('rejects CUSTOM frequency on package update', async () => {
      prismaMock.package.findUnique.mockResolvedValue({
        id: 10,
        name: 'MfanisiBoda',
        slug: 'mfanisi-boda',
        isActive: false,
      });

      await expect(
        service.updatePackage(
          10,
          {
            paymentFrequencies: [
              { frequency: PaymentFrequency.CUSTOM, installmentCount: 10 },
            ],
          },
          'corr-1'
        )
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('rejects changing the product number after customers are allocated', async () => {
      prismaMock.package.findUnique.mockResolvedValue({
        id: 10,
        name: 'MfanisiBoda',
        slug: 'mfanisi-boda',
        policyNumberFormat: 'MP/BODA/{auto-increasing-policy-number}',
        memberNumberFormat:
          'BODA{auto-increasing-policy-number}-{auto-increasing-member-number}',
      });
      prismaMock.packageSchemeCustomer.count.mockResolvedValue(1);

      await expect(
        service.updatePackage(
          10,
          { policyNumberCode: 'NEWCD' },
          'corr-1'
        )
      ).rejects.toMatchObject({
        errorDetails: {
          policyNumberCode:
            'Policy and member number formats cannot be changed after customers have been allocated to this package',
        },
      });
    });

    it('rejects updating to a product number used by another package', async () => {
      prismaMock.package.findUnique.mockResolvedValue({
        id: 10,
        name: 'MfanisiBoda',
        slug: 'mfanisi-boda',
        policyNumberFormat: 'MP/BODA/{auto-increasing-policy-number}',
        memberNumberFormat:
          'BODA{auto-increasing-policy-number}-{auto-increasing-member-number}',
      });
      prismaMock.packageSchemeCustomer.count.mockResolvedValue(0);
      prismaMock.package.findFirst.mockResolvedValue({ id: 22 });

      await expect(
        service.updatePackage(
          10,
          { policyNumberCode: 'MFG' },
          'corr-1'
        )
      ).rejects.toMatchObject({
        errorDetails: {
          policyNumberCode:
            'This product number has already been used for another package',
        },
      });
    });
  });

  describe('createScheme postpaid frequency vs package', () => {
    it('rejects a duplicate scheme name with the admin-facing message', async () => {
      prismaMock.scheme.findFirst.mockResolvedValue({ id: 7, schemeName: 'Amsea Mombasa' });
      prismaMock.package.findUnique.mockResolvedValue({ parentsSupported: true });

      await expect(
        service.createScheme(
          {
            schemeName: 'Amsea Mombasa',
            description: 'Group of traders in Mombasa',
            packageId: 8,
            generalSchemeWaitingPeriod: 30,
            parentsSupported: true,
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toMatchObject({
        errorDetails: {
          schemeName: 'A scheme of this name already exists.',
        },
      });
    });

    it('rejects postpaid frequency not supported by package', async () => {
      prismaMock.scheme.findFirst.mockResolvedValue(null);
      prismaMock.packagePaymentFrequency.findUnique.mockResolvedValue(null);

      await expect(
        service.createScheme(
          {
            schemeName: 'Boda Drivers',
            description: 'Postpaid scheme',
            isPostpaid: true,
            frequency: PaymentFrequency.QUARTERLY,
            startDate: '2026-07-07',
            packageId: 10,
            generalSchemeWaitingPeriod: 0,
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('rejects CUSTOM for postpaid schemes', async () => {
      prismaMock.scheme.findFirst.mockResolvedValue(null);

      await expect(
        service.createScheme(
          {
            schemeName: 'Boda Drivers',
            description: 'Postpaid scheme',
            isPostpaid: true,
            frequency: PaymentFrequency.CUSTOM,
            paymentCadence: 10,
            startDate: '2026-07-07',
            packageId: 10,
            generalSchemeWaitingPeriod: 0,
          },
          'user-1',
          'corr-1'
        )
      ).rejects.toBeInstanceOf(ValidationException);
    });

    it('creates a postpaid scheme without a start date', async () => {
      const createdScheme = {
        id: 41,
        schemeName: 'ALTO Scheme',
        description: 'Postpaid scheme',
        isActive: true,
        isPostpaid: true,
        frequency: PaymentFrequency.WEEKLY,
        paymentCadence: 7,
        paymentAcNumber: 'G998',
        startDate: null,
        endDate: null,
        nominalPaymentPeriodEndDate: null,
        createdBy: 'user-1',
        createdAt: new Date('2026-08-12T00:00:00.000Z'),
        updatedAt: new Date('2026-08-12T00:00:00.000Z'),
      };

      prismaMock.scheme.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(createdScheme);
      prismaMock.packagePaymentFrequency.findUnique.mockResolvedValue({
        id: 1,
        installmentCount: 39,
      });
      paymentAccountNumberServiceMock.generateForScheme.mockResolvedValue('G998');

      let schemeCreateData: Record<string, unknown> | undefined;
      prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          scheme: {
            create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => {
              schemeCreateData = data;
              return Promise.resolve({ ...createdScheme, ...data });
            }),
          },
          packageScheme: { create: jest.fn().mockResolvedValue({ id: 1 }) },
        };
        return cb(tx);
      });

      const result = await service.createScheme(
        {
          schemeName: 'ALTO Scheme',
          description: 'Postpaid scheme',
          isPostpaid: true,
          frequency: PaymentFrequency.WEEKLY,
          packageId: 10,
          generalSchemeWaitingPeriod: 0,
        },
        'user-1',
        'corr-1'
      );

      expect(schemeCreateData?.startDate).toBeNull();
      expect(schemeCreateData?.endDate).toBeNull();
      expect(schemeCreateData?.nominalPaymentPeriodEndDate).toBeNull();
      expect(result.startDate).toBeNull();
      expect(result.paymentAcNumber).toBe('G998');
    });

    it('creates a postpaid scheme without coverage dates even if a start date is sent', async () => {
      const createdScheme = {
        id: 42,
        schemeName: 'ALTO Scheme',
        description: 'Postpaid scheme',
        isActive: true,
        isPostpaid: true,
        frequency: PaymentFrequency.WEEKLY,
        paymentCadence: 7,
        paymentAcNumber: 'G999',
        startDate: null,
        endDate: null,
        nominalPaymentPeriodEndDate: null,
        createdBy: 'user-1',
        createdAt: new Date('2026-08-12T00:00:00.000Z'),
        updatedAt: new Date('2026-08-12T00:00:00.000Z'),
      };

      prismaMock.scheme.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(createdScheme);
      prismaMock.packagePaymentFrequency.findUnique.mockResolvedValue({
        id: 1,
        installmentCount: 39,
      });
      paymentAccountNumberServiceMock.generateForScheme.mockResolvedValue('G999');

      let schemeCreateData: Record<string, unknown> | undefined;
      prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          scheme: {
            create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => {
              schemeCreateData = data;
              return Promise.resolve({
                ...createdScheme,
                ...data,
              });
            }),
          },
          packageScheme: {
            create: jest.fn().mockResolvedValue({ id: 1 }),
          },
        };
        return cb(tx);
      });

      const result = await service.createScheme(
        {
          schemeName: 'ALTO Scheme',
          description: 'Postpaid scheme',
          isPostpaid: true,
          frequency: PaymentFrequency.WEEKLY,
          startDate: '2026-07-07',
          packageId: 10,
          generalSchemeWaitingPeriod: 14,
        },
        'user-1',
        'corr-1'
      );

      expect(schemeCreateData?.startDate).toBeNull();
      expect(schemeCreateData?.endDate).toBeNull();
      expect(schemeCreateData?.nominalPaymentPeriodEndDate).toBeNull();
      expect(result.startDate).toBeNull();
      expect(result.endDate).toBeNull();
      expect(result.nominalPaymentPeriodEndDate).toBeNull();
      expect(result.paymentAcNumber).toBe('G999');
    });
  });
});
