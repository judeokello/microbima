import { resolveBrandAmbassadorRoles } from '../../utils/brand-ambassador-staff-roles.util';

describe('resolveBrandAmbassadorRoles', () => {
  it('forces agent-only roles when isStaff is false', () => {
    expect(
      resolveBrandAmbassadorRoles(false, ['brand_ambassador', 'customer_care', 'registration_admin']),
    ).toEqual(['brand_ambassador']);
  });

  it('forces agent-only roles when isStaff is false even if roles empty', () => {
    expect(resolveBrandAmbassadorRoles(false, [])).toEqual(['brand_ambassador']);
  });

  it('preserves requested roles when isStaff is true', () => {
    expect(
      resolveBrandAmbassadorRoles(true, ['customer_care', 'requisition']),
    ).toEqual(['customer_care', 'requisition']);
  });

  it('allows staff without agent role', () => {
    expect(resolveBrandAmbassadorRoles(true, ['registration_admin'])).toEqual([
      'registration_admin',
    ]);
  });

  it('returns empty array for staff when roles omitted so caller can validate', () => {
    expect(resolveBrandAmbassadorRoles(true, undefined)).toEqual([]);
    expect(resolveBrandAmbassadorRoles(true, null)).toEqual([]);
  });
});
