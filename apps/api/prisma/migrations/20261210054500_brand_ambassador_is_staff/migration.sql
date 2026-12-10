-- AlterTable
ALTER TABLE "brand_ambassadors" ADD COLUMN "isStaff" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: anyone with a non-agent portal role is treated as staff
UPDATE "brand_ambassadors" ba
SET "isStaff" = true
FROM auth.users u
WHERE u.id = ba."userId"
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(
      COALESCE(u.raw_user_meta_data->'roles', '[]'::jsonb)
    ) AS role_elem(role)
    WHERE role_elem.role IN (
      'customer_care',
      'registration_admin',
      'requisition',
      'setup_admin',
      'ceo',
      'finance'
    )
  );

-- CreateIndex
CREATE INDEX "brand_ambassadors_isStaff_idx" ON "brand_ambassadors"("isStaff");
