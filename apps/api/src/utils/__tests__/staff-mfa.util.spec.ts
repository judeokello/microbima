import { getJwtAal, isStaffMfaExemptPath, requiresStaffMfa } from '../staff-mfa.util';

function jwtWithPayload(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

describe('staff-mfa.util', () => {
  describe('requiresStaffMfa', () => {
    it('requires MFA for staff roles', () => {
      expect(requiresStaffMfa(['customer_care'])).toBe(true);
      expect(requiresStaffMfa(['brand_ambassador', 'registration_admin'])).toBe(true);
    });

    it('does not require MFA for agents or members', () => {
      expect(requiresStaffMfa(['brand_ambassador'])).toBe(false);
      expect(requiresStaffMfa(['customer'])).toBe(false);
      expect(requiresStaffMfa(undefined)).toBe(false);
    });
  });

  describe('getJwtAal', () => {
    it('reads aal2 from the token payload', () => {
      expect(getJwtAal(jwtWithPayload({ aal: 'aal2' }))).toBe('aal2');
    });

    it('defaults missing aal to aal1', () => {
      expect(getJwtAal(jwtWithPayload({ sub: 'user' }))).toBe('aal1');
      expect(getJwtAal('not-a-jwt')).toBe('aal1');
    });
  });

  describe('isStaffMfaExemptPath', () => {
    it('allows the BA status check used during login', () => {
      expect(
        isStaffMfaExemptPath(
          '/api/internal/partner-management/brand-ambassadors/check-status/abc',
        ),
      ).toBe(true);
    });

    it('does not exempt other internal routes', () => {
      expect(isStaffMfaExemptPath('/api/internal/partner-management/brand-ambassadors')).toBe(
        false,
      );
    });
  });
});
