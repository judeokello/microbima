/**
 * Postpaid scheme coverage dates and member policy date inheritance.
 *
 * Scheme (when postpaid):
 *   - startDate: null until the first group payment. That upload sets it.
 *   - endDate: start + 1 calendar year − 1 day (UTC)
 *   - nominalPaymentPeriodEndDate: start + (installmentCount − 1) × cadence days
 *
 * Member policy on activation (when scheme.startDate is set):
 *   - Joined on/before scheme start → policy.startDate = scheme.startDate
 *   - Joined after scheme start → policy.startDate = UTC calendar day of join
 *   - policy.endDate / nominalPaymentPeriodEndDate inherited from scheme when present
 */

import { policyEndDateFromStart } from './policy-dates.util';
import { computeNominalPaymentPeriodEndDate } from './package-payment-frequency.util';
import { addUtcCalendarDays } from './sms-format.util';

/** Cheque funds are available two UTC calendar days after the date on the cheque. */
export const CHEQUE_CLEARANCE_DAYS = 2;

export function utcCalendarDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** True when `a`'s UTC calendar day is strictly after `b`'s. */
export function isUtcCalendarDayAfter(a: Date, b: Date): boolean {
  return utcCalendarDay(a).getTime() > utcCalendarDay(b).getTime();
}

/** Add calendar months in UTC, clamping the day to the target month. */
export function addUtcCalendarMonths(date: Date, months: number): Date {
  const day = utcCalendarDay(date);
  const target = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  target.setUTCDate(Math.min(day.getUTCDate(), lastDay));
  return target;
}

/** Earliest scheme start the payment type allows. Cheque clears two days later. */
export function schemeStartAvailabilityFloor(
  paymentType: string,
  paymentMadeDate: Date
): Date {
  const paid = utcCalendarDay(paymentMadeDate);
  if (paymentType === 'CHEQUE') {
    return addUtcCalendarDays(paid, CHEQUE_CLEARANCE_DAYS);
  }
  return paid;
}

/**
 * Default scheme start on the first group payment.
 * M-Pesa, bank transfer, and Sasapay open on today. A cheque opens on its clearance day.
 */
export function defaultSchemeStartDate(params: {
  paymentType: string;
  paymentMadeDate: Date;
  today: Date;
}): Date {
  if (params.paymentType === 'CHEQUE') {
    return schemeStartAvailabilityFloor(params.paymentType, params.paymentMadeDate);
  }
  return utcCalendarDay(params.today);
}

/**
 * Returns an error message when the chosen scheme start is outside the allowed window.
 * The day must be within one calendar month of today and on or after the payment is available.
 */
export function schemeStartDateError(params: {
  schemeStart: Date;
  paymentType: string;
  paymentMadeDate: Date;
  today: Date;
}): string | null {
  const chosen = utcCalendarDay(params.schemeStart);
  const today = utcCalendarDay(params.today);
  const earliest = addUtcCalendarMonths(today, -1);
  const latest = addUtcCalendarMonths(today, 1);
  if (chosen.getTime() < earliest.getTime() || chosen.getTime() > latest.getTime()) {
    return 'Scheme start date must be within one month before or after today';
  }
  const floor = schemeStartAvailabilityFloor(params.paymentType, params.paymentMadeDate);
  if (chosen.getTime() < floor.getTime()) {
    if (params.paymentType === 'CHEQUE') {
      return 'Scheme start date cannot be before two days after the cheque date';
    }
    return 'Scheme start date cannot be before the payment date';
  }
  return null;
}

export function computeSchemeEndDateFromStart(startDate: Date): Date {
  return policyEndDateFromStart(utcCalendarDay(startDate));
}

export function computeSchemeNominalPaymentPeriodEndDate(params: {
  startDate: Date;
  expectedInstallmentCount: number;
  paymentCadence: number;
}): Date {
  const start = utcCalendarDay(params.startDate);
  const endDate = computeSchemeEndDateFromStart(start);
  return computeNominalPaymentPeriodEndDate({
    startDate: start,
    expectedInstallmentCount: params.expectedInstallmentCount,
    paymentCadence: params.paymentCadence,
    policyEndDate: endDate,
  });
}

export type PostpaidSchemeDateFields = {
  startDate: Date;
  endDate: Date;
  nominalPaymentPeriodEndDate: Date;
};

/** Derive end + nominal from start, cadence, and package installment count. */
export function derivePostpaidSchemeCoverageDates(params: {
  startDate: Date;
  expectedInstallmentCount: number;
  paymentCadence: number;
}): PostpaidSchemeDateFields {
  const startDate = utcCalendarDay(params.startDate);
  const endDate = computeSchemeEndDateFromStart(startDate);
  const nominalPaymentPeriodEndDate = computeSchemeNominalPaymentPeriodEndDate({
    startDate,
    expectedInstallmentCount: params.expectedInstallmentCount,
    paymentCadence: params.paymentCadence,
  });
  return { startDate, endDate, nominalPaymentPeriodEndDate };
}

/**
 * Resolve member policy coverage dates from scheme + enrollment join time.
 * Returns null when scheme has no startDate (legacy schemes — caller falls back).
 */
export function resolvePostpaidMemberPolicyDates(params: {
  schemeStartDate: Date | null | undefined;
  schemeEndDate: Date | null | undefined;
  schemeNominalPaymentPeriodEndDate: Date | null | undefined;
  memberJoinedAt: Date;
}): {
  startDate: Date;
  endDate: Date;
  nominalPaymentPeriodEndDate: Date | null;
} | null {
  if (params.schemeStartDate == null) {
    return null;
  }

  const schemeStart = utcCalendarDay(params.schemeStartDate);
  const joined = utcCalendarDay(params.memberJoinedAt);

  const startDate = isUtcCalendarDayAfter(joined, schemeStart) ? joined : schemeStart;

  const endDate =
    params.schemeEndDate != null
      ? utcCalendarDay(params.schemeEndDate)
      : computeSchemeEndDateFromStart(startDate);

  const nominalPaymentPeriodEndDate =
    params.schemeNominalPaymentPeriodEndDate != null
      ? utcCalendarDay(params.schemeNominalPaymentPeriodEndDate)
      : null;

  return { startDate, endDate, nominalPaymentPeriodEndDate };
}

/**
 * Parse a CSV paid-date cell. Kenya uploads use D/M/Y; ISO YYYY-MM-DD is also accepted.
 * `new Date('02/09/2026')` would otherwise be 9 Feb in US parsing.
 */
export function parsePostpaidPaidDate(raw: string | null | undefined): Date | null {
  if (!raw?.trim()) return null;
  const s = raw.trim();

  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const iso = new Date(s);
    return Number.isNaN(iso.getTime()) ? null : iso;
  }

  const dmy = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return new Date(Date.UTC(year, month - 1, day));
  }

  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}
