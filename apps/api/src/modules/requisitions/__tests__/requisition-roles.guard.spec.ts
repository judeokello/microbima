import { validateRequisitionRoleAssignment } from '../../../utils/requisition-roles.util';
import { ValidationException } from '../../../exceptions/validation.exception';
import { ErrorCodes } from '../../../enums/error-codes.enum';
import { AppRoles } from '../../../utils/roles.util';

describe('requisition-roles.guard', () => {
  describe('validateRequisitionRoleAssignment', () => {
    it('should refuse CEO and finance roles on the same user', () => {
      const userId = 'user-123';
      const rolesToAssign = [AppRoles.CEO, AppRoles.FINANCE];

      try {
        validateRequisitionRoleAssignment(userId, rolesToAssign);
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
        const ex = error as ValidationException;
        expect(ex.errorCode).toBe(ErrorCodes.VALIDATION_ERROR);
        expect(ex.errorDetails).toMatchObject({
          roles: expect.stringContaining('cannot be assigned both CEO and finance'),
        });
      }
    });

    it('should refuse finance stand-in if user has CEO role', () => {
      const standInUserId = 'user-456';

      try {
        validateRequisitionRoleAssignment(
          standInUserId,
          [AppRoles.BRAND_AMBASSADOR],
          { isCeo: true }
        );
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
        const ex = error as ValidationException;
        expect(ex.errorCode).toBe(ErrorCodes.VALIDATION_ERROR);
        expect(ex.errorDetails).toMatchObject({
          standIn: expect.stringContaining('cannot be the CEO'),
        });
      }
    });

    it('should refuse finance stand-in if user has finance role', () => {
      const standInUserId = 'user-789';

      try {
        validateRequisitionRoleAssignment(
          standInUserId,
          [AppRoles.FINANCE, AppRoles.REQUISITION],
          { isFinance: true } // Explicitly marking as stand-in validation context
        );
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
        const ex = error as ValidationException;
        expect(ex.errorCode).toBe(ErrorCodes.VALIDATION_ERROR);
        expect(ex.errorDetails).toMatchObject({
          standIn: expect.stringContaining('cannot have the finance role'),
        });
      }
    });

    it('should allow CEO role without finance', () => {
      const userId = 'user-123';
      const rolesToAssign = [AppRoles.CEO, AppRoles.REQUISITION];

      expect(() => validateRequisitionRoleAssignment(userId, rolesToAssign)).not.toThrow();
    });

    it('should allow finance role without CEO', () => {
      const userId = 'user-456';
      const rolesToAssign = [AppRoles.FINANCE, AppRoles.REQUISITION];

      expect(() => validateRequisitionRoleAssignment(userId, rolesToAssign)).not.toThrow();
    });

    it('should allow stand-in without CEO or finance roles', () => {
      const standInUserId = 'user-789';
      const rolesToAssign = [AppRoles.REQUISITION, AppRoles.BRAND_AMBASSADOR];

      expect(() => validateRequisitionRoleAssignment(standInUserId, rolesToAssign)).not.toThrow();
    });

    it('should allow requisition role alone', () => {
      const userId = 'user-111';
      const rolesToAssign = [AppRoles.REQUISITION];

      expect(() => validateRequisitionRoleAssignment(userId, rolesToAssign)).not.toThrow();
    });

    it('should validate when updating existing user roles', () => {
      const userId = 'user-222';

      // Adding finance to a user who already has CEO should fail
      try {
        validateRequisitionRoleAssignment(userId, [AppRoles.CEO, AppRoles.FINANCE]);
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
      }
    });

    it('should handle empty roles array', () => {
      const userId = 'user-333';
      const rolesToAssign: string[] = [];

      expect(() => validateRequisitionRoleAssignment(userId, rolesToAssign)).not.toThrow();
    });

    it('should validate multiple users independently', () => {
      // User 1: CEO only - valid
      expect(() =>
        validateRequisitionRoleAssignment('user-1', [AppRoles.CEO])
      ).not.toThrow();

      // User 2: Finance only - valid
      expect(() =>
        validateRequisitionRoleAssignment('user-2', [AppRoles.FINANCE])
      ).not.toThrow();

      // User 3: Both - invalid
      try {
        validateRequisitionRoleAssignment('user-3', [AppRoles.CEO, AppRoles.FINANCE]);
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
      }
    });
  });
});
