# Research: Staff Requisitions and Reimbursements

**Branch**: `006-staff-requisitions`  
**Date**: 2026-12-10  
**Spec**: [spec.md](./spec.md)

Guidance from planning intake: technical choices that are not settled may be **deferred to implementation discussion**. This file separates firm decisions (needed to shape the data model and contracts) from open items.

## Decisions (resolved for planning)

### R1 — Module placement

- **Decision**: NestJS feature module under `apps/api/src/modules/requisitions/` (services, controllers, DTOs, storage helper). Portal UI under `apps/agent-registration` in a dedicated requisitions area (routes + components), wired into staff navigation by role.
- **Rationale**: Matches messaging/LCT module style; keeps RBAC and Prisma access on the internal API.
- **Alternatives considered**: Controllers-only under `controllers/internal` without a module — rejected (too large for a flat service). Separate microservice — rejected (constitution monorepo / API-first).

### R2 — Roles

- **Decision**: Add three app roles on Supabase `user_metadata.roles`: `requisition`, `ceo`, `finance`. Extend `AppRoles` / portal `ROLES`. Show only `requisition` on BA registration/edit role checkboxes. Assign `ceo` / `finance` outside that UI (operator / DB), with validation that CEO ≠ finance user and finance stand-in ≠ CEO / finance role holder.
- **Rationale**: Spec FR-020 and clarify session.
- **Alternatives considered**: Encode CEO/finance only as setup-table user ids without roles — rejected (visibility and guards need role checks; setup still names stand-ins and special approvers).

### R3 — Money storage

- **Decision**: Store line and payable amounts as integer **whole Kenyan shillings** (not cents). Reject non-integers and ≤ 0.
- **Rationale**: Spec whole-shillings-only; avoids accidental cents UI. Differs from BA payout “cents” convention — document in code comments.
- **Alternatives considered**: Store cents for consistency with BA payouts — rejected (product rule forbids cents).

### R4 — File storage and downloads

- **Decision**: Private bucket `requisition-documents` (already on staging/production). Path `{submissionId}/{fileId}` with original name only in DB. Upload via API with service role. **Download: authorize on API, then issue a short-lived Supabase Storage signed URL** (`createSignedUrl`), same primitive already used in messaging attachments. Local/dev may use filesystem mirror like messaging.
- **Rationale**: Spec privacy rules; user preference for signed URLs; existing `MessagingAttachmentService.getPresignedUrl` pattern.
- **Alternatives considered**:
  - Always stream file bytes through Nest — works but heavier for large images; keep as fallback if signed URL TTL/UX is wrong at implement time.
  - Public bucket or anon policies — rejected.
  - Custom app-level HMAC “signing key” separate from Supabase — only if Supabase signed URLs prove insufficient; discuss at implement.

### R5 — Email and SMS

- **Decision**: Reuse messaging outbox / SMTP / Africa’s Talking path for notifications. Requisition-specific template keys (or equivalent) for submit, action-required, decided, nudge, CEO-unavailable awareness. Action links point at portal confirm pages; **decision never commits on GET**. Mail/SMS failure does not roll back domain actions (spec FR-022).
- **Rationale**: Spec + existing messaging infrastructure.
- **Alternatives considered**: Ad-hoc nodemailer outside outbox — rejected (no delivery history/retry consistency).

### R6 — Activity log

- **Decision**: Persist every state-changing action and notification attempt in a **durable sibling activity table** (e.g. `requisition_activity_events`) with a shared service façade matching `EntityStatusChange` fields (actor, time, from, to, reason, correlation id). Do **not** reshape policy/customer `EntityStatusChange` rows for requisitions. Do **not** use console-only logging.
- **Rationale**: Spec FR-026 (accepted D3); safer than altering the policy/customer status-change schema; still auditable alongside existing history via the façade.
- **Alternatives considered**: Extend `EntityStatusChange` for requisitions — rejected (customer/policy FK constraints and risk to existing flows). Console/`Logger` only — rejected. Campaign-style JSON audit only on the submission — insufficient for company setup events and cross-submission queries.

### R7 — Approval setup

- **Decision**: Single settings row (or keyed `system_settings` + typed snapshot fields) for: finance stand-in user id, CEO-own first approver user id, finance-own second approver user id, CEO unavailable flag and/or date range, SMS-nudge enabled (default off).
- **Rationale**: Spec setup screen; system-settings snapshot pattern already used for messaging flags.
- **Alternatives considered**: Only env vars — rejected (finance must change unavailability in-app).

### R8 — Short number

- **Decision**: Human number `RQ-YYYY-####` assigned at first submit, stable across withdraw/resubmit. Year is UTC calendar year.
- **Rationale**: Spec FR-010.
- **Alternatives considered**: UUID only in UI — rejected (ops need short refs).

### R9 — Concurrent decisions

- **Decision**: First successful write wins for a line decision (optimistic version / status check in transaction). Applies to CEO vs named manager and finance vs stand-in.
- **Rationale**: Spec clarify session.
- **Alternatives considered**: Last-write-wins — rejected.

### R10 — Testing

- **Decision**: Jest TDD for API domain/service (approval matrix, payout rules, RBAC, activity write-on-success). Portal: Independent Tests + quickstart (no new FE test framework required for this plan).
- **Rationale**: Matches campaigns/messaging feature plans.

---

## Deferred items — product/UX accepted defaults (2026-12-10)

Stakeholder accepted the suggested defaults below. Engineering items remain preferred defaults for implement/tasks.

| ID | Decision |
|----|----------|
| D1 | Short-lived Supabase signed URL (~5 min); Nest stream for local/dev if needed |
| D2 | Use Supabase `createSignedUrl` (no custom app signing key unless later required) |
| D3 | **Accepted**: sibling activity table (`requisition_activity_events`) + shared service façade (do not reshape `EntityStatusChange`) |
| D4 | Opaque one-time tokens in DB for email Approve/Decline links |
| D5 | Yearly counter table with lock / max+1 |
| D6 | Soft cap **20** lines per submission |
| D7 | Week = Monday–Sunday **UTC**; aggregates on-read SQL unless perf forces cache |
| D8 | Top-level **Requisitions** nav in the staff dashboard (`apps/agent-registration/.../dashboard/layout.tsx`) |
| D9 | **Seed SQL** templates for v1; Templates admin UI later |
| D10 | Root gets **company lists/dashboard read-only** (open submissions/files/activity; no payout/setup edit unless roles held) |
| D11 | **No** virus scanning in this version |
| D12 | **No** Idempotency-Key header in v1; first-wins concurrency is enough |

---

## Constitution / platform notes

- Prisma **migrations only** (no `db push`).
- New `public` tables inherit RLS via existing event trigger; no `anon`/`authenticated` open policies; no `FORCE RLS`.
- Storage policies: none for browser roles on `requisition-documents`.
- Errors: `ValidationException`, `ErrorCodes`, response field `status`, correlation ids.
- UTC for all timestamps and date math (48h aging, week-on-week).
- If requisition SMS-nudge or email settings are added to `system_settings`, sync `MessagingSettingsSnapshot` / `SystemSettingsService` per workspace rule.
