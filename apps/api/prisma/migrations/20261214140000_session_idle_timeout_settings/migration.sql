-- Portal idle session timeout (client-enforced; Supabase Auth inactivity_timeout is Pro-only)

INSERT INTO system_settings (key, value, "updatedAt", "updatedBy")
VALUES
  ('sessionIdleTimeoutMinutes', to_jsonb(20), NOW(), NULL),
  ('sessionIdleWarningMinutes', to_jsonb(10), NOW(), NULL)
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value,
    "updatedAt" = NOW();

UPDATE system_settings_meta SET "updatedAt" = NOW() WHERE id = 1;
