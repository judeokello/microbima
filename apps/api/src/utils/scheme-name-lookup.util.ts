export function schemeLookupKey(customerId: string, packageId: number): string {
  return `${customerId}:${packageId}`;
}

type SchemeLookupRow = {
  id: number;
  customerId: string;
  packageScheme: {
    packageId: number;
    scheme: { schemeName: string } | null;
  } | null;
};

type SchemeLookupPrisma = {
  packageSchemeCustomer: {
    findMany: (args: {
      where: { customerId: { in: string[] } };
      orderBy: { id: 'asc' };
      select: {
        id: true;
        customerId: true;
        packageScheme: {
          select: {
            packageId: true;
            scheme: { select: { schemeName: true } };
          };
        };
      };
    }) => Promise<SchemeLookupRow[]>;
  };
};

/**
 * Load scheme names for customer+package pairs in one batched read.
 * When a customer has more than one enrollment for the same package, the
 * lowest package_scheme_customers.id wins so the choice is stable.
 */
export async function loadSchemeNamesByCustomerPackage(
  prisma: SchemeLookupPrisma,
  pairs: Array<{ customerId: string; packageId: number }>
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (pairs.length === 0) {
    return names;
  }

  const customerIds = [...new Set(pairs.map((pair) => pair.customerId))];
  const rows = await prisma.packageSchemeCustomer.findMany({
    where: { customerId: { in: customerIds } },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      customerId: true,
      packageScheme: {
        select: {
          packageId: true,
          scheme: { select: { schemeName: true } },
        },
      },
    },
  });

  for (const row of rows) {
    const packageId = row.packageScheme?.packageId;
    const schemeName = row.packageScheme?.scheme?.schemeName;
    if (packageId == null || !schemeName) {
      continue;
    }
    const key = schemeLookupKey(row.customerId, packageId);
    if (!names.has(key)) {
      names.set(key, schemeName);
    }
  }

  return names;
}
