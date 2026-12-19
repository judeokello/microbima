export const STAFF_MFA_ROLES = [
  'registration_admin',
  'setup_admin',
  'customer_care',
  'requisition',
  'ceo',
  'finance',
] as const;

export function requiresStaffMfa(roles: unknown): boolean {
  if (!Array.isArray(roles)) {
    return false;
  }
  const normalized = roles.map(String);
  return STAFF_MFA_ROLES.some((role) => normalized.includes(role));
}

export function getJwtAal(token: string): string {
  try {
    const payloadPart = token.split('.')[1];
    if (!payloadPart) {
      return 'aal1';
    }
    const json = Buffer.from(payloadPart, 'base64url').toString('utf8');
    const payload = JSON.parse(json) as { aal?: unknown };
    return typeof payload.aal === 'string' && payload.aal.length > 0 ? payload.aal : 'aal1';
  } catch {
    return 'aal1';
  }
}

export function isStaffMfaExemptPath(path: string, originalUrl?: string): boolean {
  const candidates = [path, originalUrl ?? ''];
  return candidates.some((value) =>
    /\/partner-management\/brand-ambassadors\/check-status\/[^/?]+/.test(value),
  );
}
