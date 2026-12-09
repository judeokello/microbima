/// <reference types="jest" />
import {
  computeSchemeEndDateFromStart,
  computeSchemeNominalPaymentPeriodEndDate,
  derivePostpaidSchemeCoverageDates,
  isUtcCalendarDayAfter,
  parsePostpaidPaidDate,
  resolvePostpaidMemberPolicyDates,
  schemeStartDateError,
  defaultSchemeStartDate,
  utcCalendarDay,
} from '../postpaid-scheme-dates.util';

describe('postpaid-scheme-dates.util', () => {
  describe('utcCalendarDay / isUtcCalendarDayAfter', () => {
    it('normalizes to UTC midnight', () => {
      const d = new Date(Date.UTC(2026, 6, 14, 15, 30, 0));
      expect(utcCalendarDay(d).toISOString()).toBe('2026-07-14T00:00:00.000Z');
    });

    it('compares calendar days only', () => {
      const earlier = new Date(Date.UTC(2026, 6, 7, 23, 0, 0));
      const later = new Date(Date.UTC(2026, 6, 8, 1, 0, 0));
      expect(isUtcCalendarDayAfter(later, earlier)).toBe(true);
      expect(isUtcCalendarDayAfter(earlier, later)).toBe(false);
      expect(isUtcCalendarDayAfter(earlier, earlier)).toBe(false);
    });
  });

  describe('scheme coverage derivation', () => {
    it('end date is start + 1 year − 1 day', () => {
      const start = new Date(Date.UTC(2026, 6, 7));
      expect(computeSchemeEndDateFromStart(start).toISOString()).toBe(
        '2027-07-06T00:00:00.000Z'
      );
    });

    it('nominal end is start + (count − 1) × cadence, capped at end', () => {
      const start = new Date(Date.UTC(2026, 6, 7));
      const nominal = computeSchemeNominalPaymentPeriodEndDate({
        startDate: start,
        expectedInstallmentCount: 39,
        paymentCadence: 7,
      });
      // 7 Jul 2026 + 38*7 = 30 Mar 2027
      expect(nominal.toISOString()).toBe('2027-03-30T00:00:00.000Z');
    });

    it('derivePostpaidSchemeCoverageDates returns all three fields', () => {
      const derived = derivePostpaidSchemeCoverageDates({
        startDate: new Date(Date.UTC(2026, 6, 7, 12, 0, 0)),
        expectedInstallmentCount: 39,
        paymentCadence: 7,
      });
      expect(derived.startDate.toISOString()).toBe('2026-07-07T00:00:00.000Z');
      expect(derived.endDate.toISOString()).toBe('2027-07-06T00:00:00.000Z');
      expect(derived.nominalPaymentPeriodEndDate.toISOString()).toBe(
        '2027-03-30T00:00:00.000Z'
      );
    });
  });

  describe('resolvePostpaidMemberPolicyDates', () => {
    const schemeStart = new Date(Date.UTC(2026, 6, 7));
    const schemeEnd = new Date(Date.UTC(2027, 6, 6));
    const schemeNominal = new Date(Date.UTC(2027, 2, 30));

    it('returns null when scheme has no startDate (legacy fallback)', () => {
      expect(
        resolvePostpaidMemberPolicyDates({
          schemeStartDate: null,
          schemeEndDate: schemeEnd,
          schemeNominalPaymentPeriodEndDate: schemeNominal,
          memberJoinedAt: new Date(Date.UTC(2026, 6, 10)),
        })
      ).toBeNull();
    });

    it('uses scheme start for members joined on or before scheme start', () => {
      const r = resolvePostpaidMemberPolicyDates({
        schemeStartDate: schemeStart,
        schemeEndDate: schemeEnd,
        schemeNominalPaymentPeriodEndDate: schemeNominal,
        memberJoinedAt: new Date(Date.UTC(2026, 6, 2, 10, 0, 0)),
      });
      expect(r?.startDate.toISOString()).toBe('2026-07-07T00:00:00.000Z');
      expect(r?.endDate.toISOString()).toBe('2027-07-06T00:00:00.000Z');
      expect(r?.nominalPaymentPeriodEndDate?.toISOString()).toBe(
        '2027-03-30T00:00:00.000Z'
      );
    });

    it('uses scheme start when joined same calendar day as scheme start', () => {
      const r = resolvePostpaidMemberPolicyDates({
        schemeStartDate: schemeStart,
        schemeEndDate: schemeEnd,
        schemeNominalPaymentPeriodEndDate: schemeNominal,
        memberJoinedAt: new Date(Date.UTC(2026, 6, 7, 18, 0, 0)),
      });
      expect(r?.startDate.toISOString()).toBe('2026-07-07T00:00:00.000Z');
    });

    it('uses join day for members enjoined after scheme start', () => {
      const r = resolvePostpaidMemberPolicyDates({
        schemeStartDate: schemeStart,
        schemeEndDate: schemeEnd,
        schemeNominalPaymentPeriodEndDate: schemeNominal,
        memberJoinedAt: new Date(Date.UTC(2026, 6, 29, 9, 0, 0)),
      });
      expect(r?.startDate.toISOString()).toBe('2026-07-29T00:00:00.000Z');
      expect(r?.endDate.toISOString()).toBe('2027-07-06T00:00:00.000Z');
      expect(r?.nominalPaymentPeriodEndDate?.toISOString()).toBe(
        '2027-03-30T00:00:00.000Z'
      );
    });

    it('parses Kenya D/M/Y paid dates instead of US M/D/Y', () => {
      expect(parsePostpaidPaidDate('02/09/2026')?.toISOString()).toBe(
        '2026-09-02T00:00:00.000Z'
      );
      expect(parsePostpaidPaidDate('2-9-2026')?.toISOString()).toBe(
        '2026-09-02T00:00:00.000Z'
      );
      expect(parsePostpaidPaidDate('2026-09-02')?.toISOString()).toBe(
        '2026-09-02T00:00:00.000Z'
      );
      expect(parsePostpaidPaidDate('')).toBeNull();
    });

    it('derives end from member start when scheme end is missing', () => {
      const r = resolvePostpaidMemberPolicyDates({
        schemeStartDate: schemeStart,
        schemeEndDate: null,
        schemeNominalPaymentPeriodEndDate: null,
        memberJoinedAt: new Date(Date.UTC(2026, 6, 29)),
      });
      expect(r?.startDate.toISOString()).toBe('2026-07-29T00:00:00.000Z');
      expect(r?.endDate.toISOString()).toBe('2027-07-28T00:00:00.000Z');
      expect(r?.nominalPaymentPeriodEndDate).toBeNull();
    });
  });

  describe('first payment scheme start', () => {
    const today = new Date(Date.UTC(2026, 11, 9));
    const chequeDate = new Date(Date.UTC(2026, 11, 2));

    it('defaults a cheque to two days after the cheque date and an instant payment to today', () => {
      expect(
        defaultSchemeStartDate({
          paymentType: 'CHEQUE',
          paymentMadeDate: chequeDate,
          today,
        }).toISOString()
      ).toBe('2026-12-04T00:00:00.000Z');
      expect(
        defaultSchemeStartDate({
          paymentType: 'MPESA',
          paymentMadeDate: chequeDate,
          today,
        }).toISOString()
      ).toBe('2026-12-09T00:00:00.000Z');
    });

    it('rejects a cheque start before clearance and a date more than a month away', () => {
      expect(
        schemeStartDateError({
          schemeStart: new Date(Date.UTC(2026, 11, 3)),
          paymentType: 'CHEQUE',
          paymentMadeDate: chequeDate,
          today,
        })
      ).toMatch(/two days after the cheque date/);
      expect(
        schemeStartDateError({
          schemeStart: new Date(Date.UTC(2026, 11, 4)),
          paymentType: 'CHEQUE',
          paymentMadeDate: chequeDate,
          today,
        })
      ).toBeNull();
      expect(
        schemeStartDateError({
          schemeStart: new Date(Date.UTC(2026, 10, 8)),
          paymentType: 'BANK_TRANSFER',
          paymentMadeDate: new Date(Date.UTC(2026, 10, 8)),
          today,
        })
      ).toMatch(/within one month/);
    });

    it('rejects an instant payment start before the payment date', () => {
      expect(
        schemeStartDateError({
          schemeStart: new Date(Date.UTC(2026, 11, 8)),
          paymentType: 'MPESA',
          paymentMadeDate: today,
          today,
        })
      ).toMatch(/before the payment date/);
    });
  });
});
