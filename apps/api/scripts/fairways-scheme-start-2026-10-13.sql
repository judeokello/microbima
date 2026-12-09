-- Move FAIRWAYS HOSPITALITY KISUMU LTD (scheme 21) cover to 13 October 2026.
-- Registration dates are not changed. A member who joined after 13 October keeps that later day.
-- Does not change policy or customer status, and does not touch LCT.
--
-- After this is applied and reviewed, re-evaluate status with the existing script:
--   SCHEME_NAMES="FAIRWAYS HOSPITALITY KISUMU LTD" node apps/api/dist/scripts/remediate-monthly-grace.js
--   APPLY=1 SCHEME_NAMES="FAIRWAYS HOSPITALITY KISUMU LTD" node apps/api/dist/scripts/remediate-monthly-grace.js
-- Do not set APPLY=1 until the dry run has been checked.

BEGIN;

UPDATE schemes s
SET
  "startDate" = TIMESTAMP '2026-10-13 00:00:00',
  "endDate" = TIMESTAMP '2027-10-12 00:00:00',
  "nominalPaymentPeriodEndDate" = LEAST(
    TIMESTAMP '2027-10-12 00:00:00',
    TIMESTAMP '2026-10-13 00:00:00'
      + ((ppf."installmentCount" - 1) * s."paymentCadence") * INTERVAL '1 day'
  ),
  "updatedAt" = now()
FROM package_schemes ps
JOIN package_payment_frequencies ppf
  ON ppf."packageId" = ps."packageId"
WHERE s.id = 21
  AND ps."schemeId" = s.id
  AND ppf.frequency = s.frequency;

UPDATE policies p
SET
  "startDate" = CASE
    WHEN (psc."createdAt" AT TIME ZONE 'UTC')::date > DATE '2026-10-13'
      THEN ((psc."createdAt" AT TIME ZONE 'UTC')::date)::timestamp
    ELSE TIMESTAMP '2026-10-13 00:00:00'
  END,
  "endDate" = s."endDate",
  "nominalPaymentPeriodEndDate" = s."nominalPaymentPeriodEndDate",
  "updatedAt" = now()
FROM package_scheme_customers psc
JOIN package_schemes ps ON ps.id = psc."packageSchemeId"
JOIN schemes s ON s.id = ps."schemeId"
WHERE ps."schemeId" = 21
  AND p."customerId" = psc."customerId"
  AND p."packageId" = ps."packageId"
  AND p."policyNumber" IS NOT NULL;

COMMIT;
