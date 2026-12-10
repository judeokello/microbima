/**
 * Non-staff accounts may only hold the agent (brand_ambassador) role.
 * Staff accounts keep the roles provided by the caller.
 */
export function resolveBrandAmbassadorRoles(
  isStaff: boolean,
  requestedRoles: string[] | undefined | null,
): string[] {
  if (!isStaff) {
    return ['brand_ambassador'];
  }
  return Array.isArray(requestedRoles) ? [...requestedRoles] : [];
}
