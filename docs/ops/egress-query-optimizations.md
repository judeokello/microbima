# Egress / query optimizations — runbook

Track of Supabase Free-plan **egress** pressure investigations and fixes (Dec 2026). Use this when production query rates or send latency look wrong: each entry states the challenge, why it hurt, what we changed, how to verify, and how to roll back or refine without guessing.

**Context:** Unified egress via Shared Pooler. DB size was small (~76 MB); cost was **chatty polling**, not table size. Measured with `pg_stat_statements` on production/staging.

---

## Index

| ID | Symptom | Fix status |
| --- | --- | --- |
| [EO-001](#eo-001-system_settings-hot-path-storm) | Millions of `system_settings` / `_meta` reads | Deployed (cache + 120s refresh) |
| [EO-002](#eo-002-messaging-outbox-5s-poll) | ~12.7 `messaging_deliveries` claim polls / min while idle | Wake-on-enqueue + 60s safety-net + EXISTS (local/ready to deploy) |
| [EO-003](#eo-003-wake-miss-visibility) | Silent ~60s SMS/email lag if wake fails | Warn + Sentry when safety-net sees recent PENDING |

Later candidates (not yet fixed here): LCT exports, M-Pesa upload paths, `policy_payments` scans, N+1 list endpoints.

---

## EO-001: `system_settings` hot-path storm

### Challenge

`pg_stat_statements` showed lifetime-scale volume on:

- `SELECT … FROM system_settings` (keys list / snapshot load)
- `system_settings_meta` existence / `updatedAt` checks

Rough scale observed during investigation: **~5.3M+** settings reads and **~5.7M** meta ops; payload contribution alone was **multi‑GB** of egress.

### Why it was a problem

1. **`getSnapshot()` always called `ensureSeedDefaults()`**, which upserted `system_settings_meta` (`@updatedAt` bump every time) and re-read keys — even when an in-memory cache could have short-circuited.
2. Messaging (and other) code hit `getSnapshot()` on a **short poll cadence** (historically tied to ~5s worker polls and a **30s** cache refresh setting).
3. Every tiny meta poll still crosses the Shared Pooler → counts as egress.

### What we changed

| Piece | Change |
| --- | --- |
| `SystemSettingsService.getSnapshot()` | Hot path: **no seed/upsert**; use in-memory snapshot; refresh from DB only when cache TTL / meta says so |
| Default + DB `systemSettingsCacheRefreshSeconds` | **30 → 120** (admin API already capped at ≤120 for propagation SLA) |
| Migration | `apps/api/prisma/migrations/20261214150000_system_settings_cache_refresh_120s/` |

Related commit batch: session idle / BA presence / scheme search / settings cache (`fefdfec` → `development` / staging / `master`).

### How to verify

On the DB (prod or staging):

```sql
-- Setting should be 120
SELECT key, value FROM system_settings
WHERE key = 'systemSettingsCacheRefreshSeconds';

-- After deploy + warm traffic: meta/settings call rates should drop sharply
-- (order of ~0.7 meta/min observed on prod post-fix vs continuous storm before).
```

In app: change a messaging setting in admin → expect propagation within ~2 minutes (120s SLA), not instantly on every request.

### Rollback / refine

- **Code:** restore previous `getSnapshot()` seed-on-every-call behavior only if admin seed is broken on empty DBs — prefer a one-shot seed on module init instead of reintroducing hot-path upserts.
- **Setting:** lower `systemSettingsCacheRefreshSeconds` toward 30 if multi-pod settings lag is unacceptable; **do not** go above 120 without raising the admin validation cap and accepting longer stale windows.
- **Do not** “fix” egress by disabling RLS or opening `anon` policies.

---

## EO-002: Messaging outbox 5s poll

### Challenge

Worker claimed / scanned `messaging_deliveries` on a tight interval (~**5s**), including when the queue was empty. Observed claim-style query rate ~**12.7/min** while idle.

### Why it was a problem

1. Outbox pattern is correct (write PENDING, worker sends), but **empty-queue polling** still hits Postgres every few seconds forever.
2. Claim path is heavier than a boolean check (`ORDER BY` + `FOR UPDATE SKIP LOCKED` in a transaction).
3. Idle egress adds up 24/7 on Free-plan Shared Pooler even with little real traffic.

### What we changed

| Piece | Change |
| --- | --- |
| `MessagingOutboxWakeService` | In-process wake: enqueue / resend / campaign dispatch call `notifyWorkAvailable()` |
| `MessagingWorker` | On wake → schedule tick **immediately** (delay 0); when idle → **60s** safety-net only |
| `MessagingOutboxRepository.hasEligibleDeliveries()` | Cheap `EXISTS` before opening a claim transaction |
| Drain | Full batch → immediate re-tick; partial → short settle (250ms) then idle |

**Not** a Postgres `NOTIFY` / trigger. Wake is **in-process** on the API machine that enqueued. Single worker loop; wakes coalesce if many notifies arrive during one pass.

Key files:

- `apps/api/src/modules/messaging/messaging-outbox-wake.service.ts`
- `apps/api/src/modules/messaging/messaging.worker.ts` (`MESSAGING_OUTBOX_SAFETY_NET_POLL_MS = 60_000`)
- `apps/api/src/modules/messaging/messaging-outbox.repository.ts`
- Call sites: `messaging.service.ts`, `campaign.dispatcher.ts`

### Expected idle behavior

- Empty outbox: ~**1 EXISTS / minute** (safety-net), unless woken.
- New message on same process: process **without** waiting ~60s.

### How to verify locally (POC)

**Automated (preferred):**

```bash
cd apps/api
pnpm test -- messaging-worker.wake
```

Fake-timer test proves: after `onModuleInit`, advancing &lt;60s does **not** poll; `notifyWorkAvailable()` triggers `hasEligibleDeliveries` immediately.

**Manual (local API + local Supabase):**

1. Start API against local DB (`pnpm` / usual Nest start for `apps/api`).
2. Confirm logs: idle worker mentions next safety-net in 60s (debug) — no claim spam every 5s.
3. Trigger a real enqueue (registration SMS, admin resend, or campaign that creates deliveries).
4. Expect a log like `Processing N claimed deliveries (tickReason=wake)` within ~1s, not ~60s.
5. Optionally watch SQL: with `log_min_duration_statement` or Prisma query log, idle should show sparse EXISTS, not continuous claim.

**Post-deploy (staging/prod):**

- `pg_stat_statements`: claim / `messaging_deliveries` due-scan rate should fall toward ~1/min idle.
- Spot-check: send a test SMS and confirm delivery leaves PENDING promptly.
- Watch Sentry for `safetyNetWakeMiss` (see EO-003).

### Rollback / refine

- **Emergency latency:** temporarily schedule a shorter safety-net (e.g. 5–15s) in `MESSAGING_OUTBOX_SAFETY_NET_POLL_MS` — restores chatty idle egress.
- **Wake broken across multiple machines:** in-process wake only wakes the process that enqueued. If we run **multiple API machines** without sticky enqueue+worker, missed wakes rely on the 60s net (EO-003 alerts). Options later: Postgres `LISTEN/NOTIFY`, Redis pub/sub, or one dedicated worker process.
- **Do not** reintroduce unconditional 5s claim without EXISTS — that was the egress hotspot.

---

## EO-003: Wake-miss visibility

### Challenge

If wake never fires (bug, unregister, multi-instance gap) but the 60s safety-net still drains the queue, **messages still send** — only delayed. Operators would see “SMS works” and never know every message waited ~tens of seconds.

### Why it was a problem

Silent degradation: no hard failure, only latency. Without an explicit signal, we would optimize egress and lose the ability to notice wake regressions.

### What we changed

On a tick scheduled as **`safety-net`** that finds due work:

1. Count due rows with `createdAt` within the last **50s** (`countDueDeliveriesCreatedSince`).
2. If **count &gt; 0** → `Logger.warn` + **Sentry** `captureMessage` tagged `operation: safetyNetWakeMiss`.
3. If count is 0 → info log only (likely legitimate `RETRY_WAIT` / `nextAttemptAt` becoming due).

### How we will know

| Signal | Meaning |
| --- | --- |
| Sentry warning `safetyNetWakeMiss` | Recent PENDING work was picked by backup poll — investigate wake path / multi-instance |
| Log: `tickReason=wake` on Processing | Healthy hot path |
| Log: safety-net + “no recent creates… likely retry/schedule” | Usually OK |
| Steady ~60s lag on **every** new send + Sentry miss alerts | Wake broken; treat as P1 for messaging latency |

### Rollback / refine

- Tune `WAKE_MISS_RECENT_MS` if false positives from slow claim races.
- If multi-pod is intentional, replace in-process wake with a shared bus before lowering the safety-net interval.

---

## Local proof checklist (wake + EXISTS)

- [ ] `pnpm test -- messaging-outbox-wake` (notify invokes handler)
- [ ] `pnpm test -- messaging-outbox.has-eligible`
- [ ] `pnpm test -- messaging-worker.wake` (fake timers: wake before 60s)
- [ ] Manual enqueue on local API → `tickReason=wake` in logs
- [ ] Idle ≥2 minutes → no 5s claim storm in query logs

---

## Investigation notes (egress overall)

- **Ingress vs egress:** overage was **egress** (bytes out of Supabase), not ingress.
- **Activity flat / DB small** ⇒ look for **poll loops**, not large result sets first.
- Prefer: cache with explicit TTL, wake-on-write, `EXISTS` before claim, batch with `SKIP LOCKED`.
- Keep this file updated when the next query family (LCT / M-Pesa / policy_payments) is fixed — same template: Challenge → Why → Change → Verify → Rollback.
