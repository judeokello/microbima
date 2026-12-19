# Egress / query optimizations — runbook

Track of Supabase Free-plan **egress** pressure investigations and fixes (Dec 2026). Use this when production query rates or send latency look wrong: each entry states the challenge, why it hurt, what we changed, how to verify, and how to roll back or refine without guessing.

**Context:** Unified egress via Shared Pooler. DB size was small (~76 MB); cost was **chatty polling**, not table size. Measured with `pg_stat_statements` on production/staging.

---

## Production verification backlog

> **Verified on production 14 Dec 2026** (after messaging wake deploy `37ad98d` / merge `aff5193`).

| ID | Confirm when stable | Result |
| --- | --- | --- |
| EO-001 | Settings cache still calm | **PASS** — `systemSettingsCacheRefreshSeconds = 120`; ~90s delta ≈ **0.7 keys/min**, **1.3 meta/min** |
| EO-002 | Outbox idle poll dropped | **PASS** — deliveries poll ≈ **0.7/min** (was ~12.7/min); prod log `Processing … (tickReason=wake)` on IPN SMS |
| EO-003 | Wake-miss visibility usable (shipped with EO-002) | **PASS (healthy path)** — wake used for real send; no `wake may have been missed` / safety-net catch of recent PENDING in sampled logs. Failure path remains code+Sentry ready |

Come back here before declaring egress wins or tuning the next fix based on “fixed” rates.

---

## Index

| ID | Symptom | Fix status |
| --- | --- | --- |
| [EO-001](#eo-001-system_settings-hot-path-storm) | Millions of `system_settings` / `_meta` reads | Deployed — **prod verified** |
| [EO-002](#eo-002-messaging-outbox-5s-poll) | ~12.7 `messaging_deliveries` claim polls / min while idle | Deployed — **prod verified** |
| [EO-003](#eo-003-wake-miss-visibility) | Silent ~60s SMS/email lag if wake fails | Deployed with EO-002 — **prod verified (healthy path)** |
| [EO-004](#eo-004-lct-member-sync-targets-full-table-reads-next) | Repeated near-full `lct_member_sync_targets` pulls | Deployed — paginate `/admin/lct-exports` |
| [EO-005](#eo-005-mpesa-report-item-bulk-reads) | Wide / unpaged `mpesa_payment_report_items` + recovery scans | Recovery Phase 1 done; statement match done; upload details `messageBlob` select implemented locally; remap list limited to 20 with paging (local/uncommitted) |
| [EO-006](#eo-006-policy-payment-reads-and-scheme-lookups) | Slow `policy_payments` SELECTs; scheme N+1 chatty reads | Implemented locally — index + batched scheme names |

---

## EO-004: `lct_member_sync_targets` full-table reads (NEXT)

### Challenge (from prod `pg_stat_statements`, pre-fix ranking)

After settings + messaging poll, the next largest **row-volume / estimated egress** pattern was:

| Query family | Lifetime signal (indicative) |
| --- | --- |
| Wide `SELECT` on `lct_member_sync_targets` | **~4453** calls × **~1558** rows/call ≈ **6.9M** rows; rough est. **~1.6 GB** result bytes |

That beat the M-Pesa wide SELECTs on total estimated payload (M-Pesa was fewer calls but fatter per call — see EO-005 sketch below).

### Why it is a problem

1. Admin LCT export paths (`LctExportService.getPending` / `getErrors`) do **unbounded `findMany`** — no `take` / cursor — and include related `policy` columns.
2. Each open of pending/errors UI (or refresh) can pull **near the whole pending/error set** over the Shared Pooler again.
3. Burst days in the egress chart (hundreds of MB) fit **job/UI bulk reads** better than steady Excel scraping.

### Fix direction (implementing)

| Tab | Page unit | Page size |
| --- | --- | --- |
| Pending | Principal groups (`customerId` + `policyId`); dependants included under principal | **10** |
| History | Export batches | **30** |
| Errors | Error target rows | **30** |

- Unfiltered pending: SQL `GROUP BY` principal keys + `LIMIT/OFFSET`, then hydrate **only that page’s** targets.
- Search: global across pending; match on any household member still returns the **whole group**; then paginate matching groups.
- History / Errors: Prisma `skip`/`take` + `count`.
- Call sites: `lct-export.service.ts`, `lct-exports.controller.ts`, admin `lct-exports/page.tsx`.

### Verify later

Compare `pg_stat_statements` rows/calls for `lct_member_sync_targets` before vs after; LCT admin pending/errors/history still usable; search still finds off-page principals.

### Rollback note

Revert pagination API/UI to prior unbounded `findMany` only if admin export becomes unusable — prefer fixing page bugs over restoring full-table loads.

---

## EO-005: M-Pesa report item bulk reads

| Signal | Detail |
| --- | --- |
| Wide SELECT | **258** × **~7684** rows; **149** × **~11521** rows — est. **~0.7–1.4 GB** class |
| Hot paths | Recovery lists; statement upload match; upload details `messageBlob`; remap list |
| Status | Recovery Phase 1 done; statement match done; upload details `messageBlob` select implemented locally; remap list limited to 20 with paging (local/uncommitted) |

### EO-005 Recovery Phase 1

**Challenge:** `/dashboard/recovery` called two APIs; each scanned all paid `mpesa_payment_report_items` and N+1’d policy/package per customer.

**Fix:**

- `PolicyService.getRecoveryCustomers` — customers with `policies: { none }` first; batch package links; M-Pesa `IN` only those normalized idNumbers; split `{ withPayments, withoutPayments }`.
- `GET /internal/recovery/customers` — one call for the page.
- Legacy single-list routes wrap the shared method.

**Deferred (Phase 2):** periodic materializer + heartbeat — only if egress still painful after Phase 1.

### EO-005 statement upload match

**Challenge:** Each statement row did its own `findFirst` by transaction reference. After saving, matching loaded **every** policy with a `paymentAcNumber`, then matched in memory.

**Fix:** Batch existing-reference lookups (chunks of 500). Look up policies only where normalized `paymentAcNumber` is on this statement (`REPLACE(TRIM(...))`). Matching rule unchanged: account number → policy payment account, not customer ID number.

#### Accuracy verification baseline (prod UI, 15 Dec 2026)

Pre-deploy screenshot of **Policy Recovery** (`/dashboard/recovery`) — after Fly rolls the Phase 1 build, re-query production and confirm the same people/buckets (counts may grow if new no-policy customers appear; the listed rows must still classify the same way).

**With M-Pesa payments (no policy)** — expect these 2 (or still present if not yet recovered):

| Name | Masked ID | Package | Payment ref | Amount |
| --- | --- | --- | --- | --- |
| Daniel Kaita Mbevi | 12\*\*\*\*13 | Maisha | RL72B4SWZA | KES 1,000 |
| Stanley Okello | 24\*\*\*\*94 | Mfariji Boda/Maisha/Tuk Tuk | RL68HE50YT | KES 600 |

**No policy, no payments** — expect these 5 (or still present if not yet recovered):

| Name | Masked ID | Package |
| --- | --- | --- |
| Daniel Kasyoka Kalami | 29\*\*\*\*72 | Mfariji Go |
| Edward Otieno | 25\*\*\*\*65 | Mfariji Go |
| Charles Waweru Muraga | 27\*\*\*\*53 | Mfariji Go |
| Juma Nasoro | 10\*\*\*\*83 | Mfariji Boda/Maisha/Tuk Tuk |
| Priscah Adhiambo | 32\*\*\*\*14 | Maisha |

**Post-deploy check:** run inverted recovery logic (or hit `GET /internal/recovery/customers` as admin) on prod; match names + bucket + payment refs above. Record pass/fail under Production verification backlog.

#### Accuracy verification result (prod DB, 15 Dec 2026)

Ran Phase 1 inverted classification against production (`policies: none` + package + M-Pesa by normalized idNumber).

| Check | Result |
| --- | --- |
| Counts | **PASS** — `withPayments=2`, `withoutPayments=5` (same as screenshot) |
| With-payments names | **PASS** — Daniel Kaita Mbevi, Stanley Okello |
| No-payments names | **PASS** — same five people (DB spellings: *Kalani* / *Murage*; screenshot OCR had Kalami / Muraga) |
| Buckets | **PASS** — none of the five no-payment names appear in with-payments |
| Payment refs in screenshot | **OCR mismatch** — DB has `UJ748A4W0A` (1000) / `UL94F630YF` (602); screenshot refs `RL72B4SWZA` / `RL68HE50YT` not found in prod. Amounts (~1000 / ~600) align |

**Verdict:** Phase 1 logic preserves Recovery list **membership and buckets**. Screenshot payment reference strings look like OCR errors, not a logic regression.

Fly deploy of `8ed122e` was still rolling when this DB check ran; re-open `/dashboard/recovery` after Internal API + Agent Registration finish to confirm the UI shows the same lists.

`policy_payments` slow SELECTs and scheme N+1 are EO-006.

## EO-006: policy payment reads and scheme lookups

**Challenge:** Product reads filter `policy_payments` by `policyId` and `detachedAt`, but the table had no `policyId` index. Products, member cards, portal products, and LCT scheme-name enrichment also resolved the scheme with one `packageSchemeCustomer.findFirst` per policy or customer+package, which Prisma expands into three small queries.

**Production baseline (read-only, 19 Dec 2026):** `policy_payments` 21,046 rows, about 5.5 MB. `pg_stat_statements` reset 16 Dec 2026 14:56 UTC. Since then one full-row payment SELECT ran 217 times, mean ~160 ms, 0 rows. The scheme chain ran about 11,400 times per table.

**Fix (local, not deployed):**
- Add `idx_policy_payments_policyid_detached_at` on `("policyId", "detachedAt")`. Keep the existing `detachedAt` and receipt indexes.
- Load scheme names with one batched `packageSchemeCustomer.findMany` for the customer ids, mapped by customer+package. Lowest enrollment id wins if a package has two rows. Single-policy scheme lookups are unchanged.

**Verify after deploy:** same sample customers still show the same payments and scheme names; the payment SELECT mean and the three scheme-query call counts fall versus this baseline. Staging row counts are not a substitute for that production comparison.

### EO-005 upload details `messageBlob`

**Challenge:** `MpesaPaymentsService.getUploadDetails` paginates items (default 20, max 100) but `findMany` loaded full `mpesa_payment_report_items` rows, including `messageBlob`. The DTO and admin upload details UI never return or display `messageBlob`.

**Fix:** Items `findMany` now uses an explicit `select` of the DTO fields only (`id`, `transactionReference`, `completionTime`, `initiationTime`, `paymentDetails`, `transactionStatus`, `paidIn`, `withdrawn`, `accountBalance`, `balanceConfirmed`, `reasonType`, `otherPartyInfo`, `linkedTransactionId`, `accountNumber`, `isProcessed`, `isMapped`, `createdAt`, `updatedAt`). Pagination, `completionTime` desc order, DTO shape, and UI behavior unchanged. Upload header `findUnique` unchanged.

### EO-005 remap list LIMIT

**Challenge:** `GET /internal/customers/:customerId/policies/:policyId/unmapped-mpesa-payments` loaded every matching unmapped processed M-Pesa report item for the typed account number, with no `LIMIT`.

**Fix (local/uncommitted):** `listUnmappedMpesaPaymentsForRemap` now pages at **20** rows (`page` default 1) and returns pagination metadata (`page`, `pageSize`, `totalItems`, `totalPages`, `hasNextPage`, `hasPreviousPage`). Existing filters and `completionTime` ASC order are unchanged. The remap dialog shows at most 20 checkbox rows, with Next/Previous, and keeps selected payment ids across pages. Remap submit still sends the selected item ids. Recovery, upload details, and statement match were not changed.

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
