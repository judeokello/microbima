-- Reduce system settings cache polling from 30s to 120s (settings rarely change).
-- Aligns with the existing admin API max / 2-minute multi-instance propagation SLA.

INSERT INTO system_settings (key, value, "updatedAt", "updatedBy")
VALUES ('systemSettingsCacheRefreshSeconds', to_jsonb(120), NOW(), NULL)
ON CONFLICT (key) DO UPDATE
SET value = to_jsonb(120),
    "updatedAt" = NOW();

UPDATE system_settings_meta SET "updatedAt" = NOW() WHERE id = 1;
