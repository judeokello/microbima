-- Speed policy payment reads that filter by policy and detachedAt.
CREATE INDEX IF NOT EXISTS "idx_policy_payments_policyid_detached_at"
  ON "policy_payments" ("policyId", "detachedAt");
