-- Assign CEO / finance portal roles for staff requisitions (006).
-- Run in the target environment's Supabase SQL editor (staging or production).
--
-- Roles live in auth.users.raw_user_meta_data.roles (jsonb string array).
-- This script ADDS the role if missing and leaves other roles intact.
--
-- Replace the two emails below before running.

-- =============================================================================
-- 1) Preview current users / roles
-- =============================================================================
SELECT
  id,
  email,
  raw_user_meta_data -> 'roles' AS roles
FROM auth.users
WHERE lower(email) IN (
  lower('CEO_EMAIL_HERE@example.com'),
  lower('FINANCE_EMAIL_HERE@example.com')
);

-- =============================================================================
-- 2) Grant CEO role
-- =============================================================================
UPDATE auth.users
SET
  raw_user_meta_data = jsonb_set(
    COALESCE(raw_user_meta_data, '{}'::jsonb),
    '{roles}',
    (
      SELECT COALESCE(to_jsonb(array_agg(DISTINCT r)), '[]'::jsonb)
      FROM (
        SELECT jsonb_array_elements_text(
          COALESCE(raw_user_meta_data -> 'roles', '[]'::jsonb)
        ) AS r
        UNION
        SELECT 'ceo'::text
      ) roles_union
    ),
    true
  ),
  updated_at = now()
WHERE lower(email) = lower('CEO_EMAIL_HERE@example.com');

-- =============================================================================
-- 3) Grant finance role
-- =============================================================================
UPDATE auth.users
SET
  raw_user_meta_data = jsonb_set(
    COALESCE(raw_user_meta_data, '{}'::jsonb),
    '{roles}',
    (
      SELECT COALESCE(to_jsonb(array_agg(DISTINCT r)), '[]'::jsonb)
      FROM (
        SELECT jsonb_array_elements_text(
          COALESCE(raw_user_meta_data -> 'roles', '[]'::jsonb)
        ) AS r
        UNION
        SELECT 'finance'::text
      ) roles_union
    ),
    true
  ),
  updated_at = now()
WHERE lower(email) = lower('FINANCE_EMAIL_HERE@example.com');

-- =============================================================================
-- 4) Verify
-- =============================================================================
SELECT
  id,
  email,
  raw_user_meta_data -> 'roles' AS roles
FROM auth.users
WHERE lower(email) IN (
  lower('CEO_EMAIL_HERE@example.com'),
  lower('FINANCE_EMAIL_HERE@example.com')
);

-- Notes:
-- - Do not put both ceo and finance on the same user.
-- - Staff who create requisitions need the separate 'requisition' role
--   (assignable via BA registration/edit UI).
-- - After UPDATE, the user may need to sign out and sign in again so the
--   JWT / session picks up the new roles.
