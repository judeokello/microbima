import { validateRequisitionAmount } from '../requisition-amount.util';
import { ValidationException } from '../../../exceptions/validation.exception';
import { ErrorCodes } from '../../../enums/error-codes.enum';

describe('requisition-amount.util', () => {
  describe('validateRequisitionAmount', () => {
    it('should accept valid whole positive amounts', () => {
      expect(() => validateRequisitionAmount(1, 'amount')).not.toThrow();
      expect(() => validateRequisitionAmount(100, 'amount')).not.toThrow();
      expect(() => validateRequisitionAmount(50000, 'amount')).not.toThrow();
      expect(() => validateRequisitionAmount(999999, 'amount')).not.toThrow();
    });

    it('should reject zero amounts', () => {
      try {
        validateRequisitionAmount(0, 'amountKes');
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
        const ex = error as ValidationException;
        expect(ex.errorCode).toBe(ErrorCodes.VALIDATION_ERROR);
        expect(ex.errorDetails).toMatchObject({
          amountKes: expect.stringContaining('must be greater than 0'),
        });
      }
    });

    it('should reject negative amounts', () => {
      try {
        validateRequisitionAmount(-100, 'amountKes');
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
        const ex = error as ValidationException;
        expect(ex.errorCode).toBe(ErrorCodes.VALIDATION_ERROR);
        expect(ex.errorDetails).toMatchObject({
          amountKes: expect.stringContaining('must be greater than 0'),
        });
      }
    });

    it('should reject non-integer amounts (cents)', () => {
      try {
        validateRequisitionAmount(100.50, 'amountKes');
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
        const ex = error as ValidationException;
        expect(ex.errorCode).toBe(ErrorCodes.VALIDATION_ERROR);
        expect(ex.errorDetails).toMatchObject({
          amountKes: expect.stringContaining('must be a whole number'),
        });
      }

      try {
        validateRequisitionAmount(0.01, 'amountKes');
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
      }
    });

    it('should reject float amounts even if they look whole', () => {
      // 100.0 is technically a float
      try {
        validateRequisitionAmount(100.0000001, 'amountKes');
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
        const ex = error as ValidationException;
        expect(ex.errorCode).toBe(ErrorCodes.VALIDATION_ERROR);
        expect(ex.errorDetails).toMatchObject({
          amountKes: expect.stringContaining('must be a whole number'),
        });
      }
    });

    it('should use custom field name in error messages', () => {
      try {
        validateRequisitionAmount(0, 'lineAmount');
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
        const ex = error as ValidationException;
        expect(ex.errorDetails?.lineAmount).toBeDefined();
        expect(ex.errorDetails?.amountKes).toBeUndefined();
      }
    });

    it('should validate multiple amounts independently', () => {
      // First amount valid
      expect(() => validateRequisitionAmount(100, 'amount1')).not.toThrow();

      // Second amount invalid
      try {
        validateRequisitionAmount(-50, 'amount2');
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
      }

      // Third amount invalid (float)
      try {
        validateRequisitionAmount(99.99, 'amount3');
        fail('Should have thrown ValidationException');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationException);
      }
    });

    it('should handle edge cases', () => {
      // Very large whole number
      expect(() => validateRequisitionAmount(10000000, 'amount')).not.toThrow();

      // Exactly 1 (minimum valid)
      expect(() => validateRequisitionAmount(1, 'amount')).not.toThrow();
    });
  });
});
