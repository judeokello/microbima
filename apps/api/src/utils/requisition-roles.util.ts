import { ValidationException } from '../exceptions/validation.exception';
import { AppRoles } from './roles.util';

export interface RoleValidationOptions {
  isCeo?: boolean;
  isFinance?: boolean;
}

/**
 * Validate requisition role assignments.
 *
 * Rules:
 * - CEO and finance roles cannot be assigned to the same user
 * - Finance stand-in cannot be the CEO (when checking stand-in context)
 * - Finance stand-in cannot have the finance role (when checking stand-in context)
 *
 * @param userId - User ID being validated
 * @param rolesToAssign - Roles to assign to the user
 * @param options - Additional validation context (e.g., for stand-in checks)
 * @throws ValidationException if validation fails
 */
export function validateRequisitionRoleAssignment(
  userId: string,
  rolesToAssign: string[],
  options: RoleValidationOptions = {}
): void {
  const hasCeo = rolesToAssign.includes(AppRoles.CEO);
  const hasFinance = rolesToAssign.includes(AppRoles.FINANCE);

  // Rule 1: CEO and finance roles cannot be on the same user
  if (hasCeo && hasFinance) {
    throw ValidationException.forField(
      'roles',
      'User cannot be assigned both CEO and finance roles'
    );
  }

  // Rules 2-3: Stand-in validation (only when explicitly checking stand-in context)
  const isStandInValidation = options.isCeo !== undefined || options.isFinance !== undefined;

  if (isStandInValidation) {
    // Rule 2: Stand-in cannot be the CEO
    if (options.isCeo || hasCeo) {
      throw ValidationException.forField('standIn', 'Finance stand-in cannot be the CEO');
    }

    // Rule 3: Stand-in cannot have the finance role
    if (options.isFinance || hasFinance) {
      throw ValidationException.forField(
        'standIn',
        'Finance stand-in cannot have the finance role'
      );
    }
  }
}

/**
 * Check if user has CEO role
 */
export function isCeoUser(roles: string[] | null | undefined): boolean {
  return roles?.includes(AppRoles.CEO) ?? false;
}

/**
 * Check if user has finance role
 */
export function isFinanceUser(roles: string[] | null | undefined): boolean {
  return roles?.includes(AppRoles.FINANCE) ?? false;
}

/**
 * Check if user has requisition role
 */
export function isRequisitionUser(roles: string[] | null | undefined): boolean {
  return roles?.includes(AppRoles.REQUISITION) ?? false;
}
