import { ValidationException } from '../../exceptions/validation.exception';

/**
 * Validate requisition amount: must be a whole positive integer (whole KES > 0).
 *
 * Note: Differs from BA payout "cents" convention — requisitions use whole shillings only.
 *
 * @param amount - Amount to validate
 * @param fieldName - Field name for error message
 * @throws ValidationException if amount is invalid
 */
export function validateRequisitionAmount(amount: number, fieldName: string): void {
  // Check if amount is a whole number (not a float with decimals)
  if (!Number.isInteger(amount)) {
    throw ValidationException.forField(
      fieldName,
      'Amount must be a whole number (no cents allowed)'
    );
  }

  // Check if amount is greater than 0
  if (amount <= 0) {
    throw ValidationException.forField(fieldName, 'Amount must be greater than 0');
  }
}
