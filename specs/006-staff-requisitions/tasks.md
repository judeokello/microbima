# Tasks: Staff Requisitions and Reimbursements

**Input**: Design documents from `/specs/006-staff-requisitions/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/openapi.yaml](./contracts/openapi.yaml), [quickstart.md](./quickstart.md)

**Tests**: **TDD required for API/domain** ([plan.md](./plan.md) / research R10). For each story: write failing Jest tests first under `apps/api/src/modules/requisitions/__tests__/`, confirm they fail, then implement until green. **UI** validated via Spec Independent Tests + [quickstart.md](./quickstart.md) — no new frontend test framework.

**Organization**: Phases by user story (P1 → P3). Research D1–D12 defaults are accepted in [research.md](./research.md); foundational tasks implement those choices (no open discuss gates).

## Format: `[ID] [P?] [Story?] Description`

- **[P]**: Parallelizable (different files, no incomplete dependency)
- **[USn]**: User story label (story phases only)
- Every task includes an exact file path

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffold module + role constants + frontend stubs without schema yet

- [X] T001 Create requisitions module folders `apps/api/src/modules/requisitions/`, `apps/api/src/modules/requisitions/__tests__/`, and `apps/api/src/dto/requisitions/` per [plan.md](./plan.md)
- [X] T002 [P] Add `REQUISITION`, `CEO`, `FINANCE` to `AppRoles` in `apps/api/src/utils/roles.util.ts`
- [X] T003 [P] Add matching `ROLES` entries in `apps/agent-registration/src/lib/supabase.ts` (`requisition`, `ceo`, `finance`)
- [X] T004 [P] Add config key for bucket name (default `requisition-documents`) in `apps/api/src/config/configuration.service.ts` and env example docs if present
- [X] T005 [P] Add frontend API stub signatures for requisitions in `apps/agent-registration/src/lib/api.ts` (list/create/submit/decide/payout/files/setup/dashboard/purposes)
- [X] T006 [P] Add top-level Requisitions nav placeholder (hidden until roles wired) in `apps/agent-registration/src/app/(main)/dashboard/layout.tsx` per Research D8

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, activity trail, roles UI gates, purposes, setup settings, storage helper, module registration — MUST complete before story work

**⚠️ CRITICAL**: No user story implementation until this phase completes

### Tests first (Foundational)

> Write these tests FIRST; ensure they FAIL before implementation

- [X] T007 [P] Write failing unit tests for purpose normalize/dedupe (trim, case-insensitive, keep first spelling) in `apps/api/src/modules/requisitions/__tests__/requisition-purpose.service.spec.ts`
- [X] T008 [P] Write failing unit tests for amount validation (whole KES > 0; reject cents/zero) in `apps/api/src/modules/requisitions/__tests__/requisition-amount.util.spec.ts`
- [X] T009 [P] Write failing unit tests for CEO≠finance and stand-in≠CEO/finance assignment guards in `apps/api/src/modules/requisitions/__tests__/requisition-roles.guard.spec.ts`
- [X] T010 [P] Write failing unit tests for activity write-in-same-tx (action rolls back if activity insert fails) in `apps/api/src/modules/requisitions/__tests__/requisition-activity.service.spec.ts`

### Implementation (Foundational)

- [X] T011 Implement accepted Research D3 sibling table `requisition_activity_events` (shared façade fields) and document final Prisma model/table names in `specs/006-staff-requisitions/data-model.md` if they diverge
- [X] T012 Extend Prisma models/enums in `apps/api/prisma/schema.prisma` per [data-model.md](./data-model.md): purposes, submissions, lines (`amountKes` int > 0, max **20** lines per FR-003/D6), files (≤10, MIME, ≤10485760 bytes), payout, setup, nudges, `requisition_activity_events`
- [X] T013 Create and apply Prisma migration via `pnpm exec prisma migrate dev --name staff_requisitions` from `apps/api` (never `db push`); ensure new public tables get RLS via existing event trigger
- [X] T014 [P] Implement purpose service in `apps/api/src/modules/requisitions/requisition-purpose.service.ts` until T007 passes
- [X] T015 [P] Implement amount helper in `apps/api/src/modules/requisitions/requisition-amount.util.ts` until T008 passes
- [X] T016 [P] Implement activity service (write-on-success, correlationId, from/to/reason) in `apps/api/src/modules/requisitions/requisition-activity.service.ts` until T010 passes
- [X] T017 Implement approval-setup persistence (stand-in, CEO-own first approver, finance-own second, unavailable switch/range, `smsNudgeEnabled` default false) in `apps/api/src/modules/requisitions/requisition-setup.service.ts`
- [X] T018 If setup/SMS flags use `system_settings`, sync `MessagingSettingsSnapshot` + `DEFAULT_SETTINGS` + `assignFromJson` in `apps/api/src/modules/messaging/messaging.types.ts` and `apps/api/src/modules/messaging/settings/system-settings.service.ts`; bump `system_settings_meta` in seed/migration (NOTE: Used approval_setup table instead with smsNudgeEnabled field)
- [X] T019 Implement storage helper (upload path `{submissionId}/{fileId}`, local/dev mirror, `createSignedUrl` ~5 min per Research D1–D2) in `apps/api/src/modules/requisitions/requisition-storage.service.ts`
- [X] T020 Implement short-number allocator `RQ-YYYY-####` (UTC year, yearly counter + lock per Research D5) in `apps/api/src/modules/requisitions/requisition-number.service.ts`
- [X] T021 Wire `RequisitionsModule` and providers in `apps/api/src/modules/requisitions/requisitions.module.ts`; register in `apps/api/src/app.module.ts`
- [X] T022 Enforce role assignment rules (CEO≠finance; hide ceo/finance on BA UI; show requisition) in `apps/api/src/services/partner-management.service.ts` and `apps/agent-registration/src/app/(main)/admin/ba-registration/page.tsx` + edit-BA dialog until T009 passes
- [X] T023 [P] Seed initial purposes (optional) and messaging template keys stubs for requisition emails in `apps/api/prisma/` seed SQL (Research D9 seed-only) (NOTE: Initial purposes seeded in migration SQL)

**Checkpoint**: Schema migrated; purpose/amount/activity/roles Jest green; module registered

---

## Phase 3: User Story 1 — Submit a requisition or reimbursement (P1) 🎯 MVP

**Goal**: Staff with `requisition` role can draft, attach files, submit (short number), withdraw before first decision

**Independent Test**: Save two-line draft; submit reimbursement with file; author sees it; reimbursement without file refused; inactive scheme badge/warning

### Tests for User Story 1 ⚠️

> Write these tests FIRST; ensure they FAIL before implementation

- [X] T024 [P] [US1] Write failing tests for create/edit/delete draft + submit validations (reimbursement files ≥1; ≤10 files; ≤20 lines; inactive snapshot) in `apps/api/src/modules/requisitions/__tests__/requisition.service.draft.spec.ts`
- [X] T025 [P] [US1] Write failing tests for withdraw before any first decision and refuse create without `requisition` role in `apps/api/src/modules/requisitions/__tests__/requisition.service.submit.spec.ts`

### Implementation for User Story 1

- [X] T026 [US1] Add DTOs for draft/submit aligned with `specs/006-staff-requisitions/contracts/openapi.yaml` in `apps/api/src/dto/requisitions/requisition.dto.ts` (`ValidationException`, `ErrorCodes`, `status`)
- [X] T027 [US1] Implement draft CRUD + submit + withdraw + scheme inactive snapshot in `apps/api/src/modules/requisitions/requisition.service.ts` until T024–T025 pass; activity + notify enqueue (mail failure must not roll back)
- [X] T028 [US1] Implement file upload/list/remove (draft-only rules) + download-url (RBAC then signed URL) in `apps/api/src/modules/requisitions/requisition-storage.service.ts` / controller
- [X] T029 [US1] Expose REST endpoints (create/list mine/get/patch/delete/submit/withdraw/files) in `apps/api/src/modules/requisitions/controllers/requisitions.controller.ts`
- [X] T029a [US1] Expose GET/POST `/requisition-purposes` in `apps/api/src/modules/requisitions/controllers/requisition-purposes.controller.ts` per [contracts/openapi.yaml](./contracts/openapi.yaml) until T007/T014 green
- [X] T030 [P] [US1] Build compose/draft UI pages under `apps/agent-registration/src/app/(main)/requisitions/` (type radio, lines, scheme picker+badge, purpose dialog, needed-by, files)
- [X] T031 [US1] Wire client calls in `apps/agent-registration/src/lib/api.ts` and show author-only draft list (pageSize 15)

**Checkpoint**: US1 Independent Test + Jest green for draft/submit

---

## Phase 4: User Story 2 — Approve or decline each line (P1)

**Goal**: First approver and finance decide line-by-line; partial approve moves approved lines forward; decline notes required

**Independent Test**: Three lines → approve two / decline one at first stage → finance approves two; payable 6,000

### Tests for User Story 2 ⚠️

- [X] T032 [P] [US2] Write failing tests for first/finance decisions, decline notes, self-approval refuse, first-wins concurrency in `apps/api/src/modules/requisitions/__tests__/requisition-approval.service.spec.ts`
- [X] T033 [P] [US2] Write failing tests for edit-approved-line clears decisions; declined resubmit returns to first approver in `apps/api/src/modules/requisitions/__tests__/requisition.service.resubmit.spec.ts`

### Implementation for User Story 2

- [X] T034 [US2] Implement `requisition-approval.service.ts` in `apps/api/src/modules/requisitions/requisition-approval.service.ts` until T032–T033 pass (CEO available path; finance + stand-in; first-wins)
- [X] T035 [US2] Expose POST decisions endpoint in `apps/api/src/modules/requisitions/controllers/requisitions.controller.ts`
- [X] T036 [US2] Build approver detail + per-line decide UI in `apps/agent-registration/src/app/(main)/requisitions/[id]/page.tsx`
- [X] T037 [US2] Notify author on decide + finance actors when lines reach finance (enqueue; no rollback on mail fail) in `apps/api/src/modules/requisitions/requisition-notify.service.ts`

**Checkpoint**: Partial approval Independent Test green

---

## Phase 5: User Story 3 — Record the payout (P1)

**Goal**: Finance records one M-Pesa or cheque payout; stand-in cannot; closes submission

**Independent Test**: Finance-approved submission → M-Pesa payout → leaves ready-to-pay; stand-in has no payout form

### Tests for User Story 3 ⚠️

- [X] T038 [P] [US3] Write failing tests for payout eligibility, amount = sum finance-approved lines, M-Pesa/cheque fields, refuse while pending lines, stand-in forbidden in `apps/api/src/modules/requisitions/__tests__/requisition-payout.service.spec.ts`

### Implementation for User Story 3

- [X] T039 [US3] Implement payout service in `apps/api/src/modules/requisitions/requisition-payout.service.ts` until T038 passes (cheque date = date written on cheque + paidAt)
- [X] T040 [US3] Expose POST payout + ready-to-pay list filter in `apps/api/src/modules/requisitions/controllers/requisitions.controller.ts`
- [X] T041 [US3] Build ready-to-pay + payout form UI (finance only) under `apps/agent-registration/src/app/(main)/requisitions/`

**Checkpoint**: Payout Independent Test green

---

## Phase 6: User Story 4 — See only what your role allows (P1)

**Goal**: Staff see own lists; CEO/finance/stand-in/root company visibility; filters; dual list membership for mixed outcomes

**Independent Test**: Two authors isolated; finance filters by person/scheme/date; ready-to-pay absent for staff

### Tests for User Story 4 ⚠️

- [X] T042 [P] [US4] Write failing tests for list scoping (author vs company vs named-only) and filters/pageSize 15 in `apps/api/src/modules/requisitions/__tests__/requisition.service.list.spec.ts`
- [X] T043 [P] [US4] Write failing tests for root open-all without approve/payout/setup and file download RBAC in `apps/api/src/modules/requisitions/__tests__/requisition.rbac.spec.ts`

### Implementation for User Story 4

- [X] T044 [US4] Implement list/get authorization matrix in `apps/api/src/modules/requisitions/requisition.service.ts` until T042–T043 pass (Research D10 root company lists read-only)
- [X] T045 [US4] Build list pages with tabs/filters (waiting first, approved, waiting finance, declined, all, ready-to-pay) under `apps/agent-registration/src/app/(main)/requisitions/`
- [X] T046 [US4] Show inactive-at-submit flags on list/detail in `apps/agent-registration/src/app/(main)/requisitions/[id]/page.tsx` and list pages under `apps/agent-registration/src/app/(main)/requisitions/` using portal patterns

**Checkpoint**: Visibility Independent Test green

---

## Phase 7: User Story 5 — Cover CEO/finance when requester or away (P2)

**Goal**: Setup screen; unavailable window + named manager; CEO/finance own-request nominators; stand-in limits

**Independent Test**: Mark CEO unavailable → staff names manager → both can decide; older item CEO-only; CEO/finance own paths use nominated people

### Tests for User Story 5 ⚠️

- [X] T047 [P] [US5] Write failing tests for setup mutations (finance vs stand-in), unavailable picker rules, CEO-own/finance-own routing in `apps/api/src/modules/requisitions/__tests__/requisition-setup.service.spec.ts`

### Implementation for User Story 5

- [X] T048 [US5] Extend approval routing in `apps/api/src/modules/requisitions/requisition-approval.service.ts` / `requisition.service.ts` until T047 passes
- [X] T049 [US5] Expose GET/PUT setup in `apps/api/src/modules/requisitions/controllers/requisition-setup.controller.ts`
- [X] T050 [US5] Build setup UI (finance full; stand-in unavailable only) in `apps/agent-registration/src/app/(main)/requisitions/setup/page.tsx`
- [X] T051 [US5] Add named-approver picker on submit when CEO unavailable in compose UI under `apps/agent-registration/src/app/(main)/requisitions/`

**Checkpoint**: User Story 5 Independent Test green

---

## Phase 8: User Story 6 — Decide from email without one-click surprise (P2)

**Goal**: Action emails with details; Approve/Decline → confirm page; opaque one-time tokens (Research D4); no mutate on GET

**Independent Test**: Open Approve while signed in → still undecided until confirm; decline without note refused; withdrawn link inert

### Tests for User Story 6 ⚠️

- [X] T052 [P] [US6] Write failing tests for action-token create/consume, GET no-op, confirm applies decisions, stale token after withdraw in `apps/api/src/modules/requisitions/__tests__/requisition-action-token.service.spec.ts`

### Implementation for User Story 6

- [X] T053 [US6] Implement opaque one-time tokens in `apps/api/src/modules/requisitions/requisition-action-token.service.ts` until T052 passes
- [X] T054 [US6] Expand `requisition-notify.service.ts` templates/enqueue (seed SQL Research D9) for submit/action/decided/CEO-unavailable awareness
- [X] T055 [US6] Build email confirm page `apps/agent-registration/src/app/(main)/requisitions/action/[token]/page.tsx` (login redirect then confirm)
- [X] T056 [US6] Ensure notification emails never attach files (describe only) in `apps/api/src/modules/requisitions/requisition-notify.service.ts`

**Checkpoint**: SC-005 style Independent Test green

---

## Phase 9: User Story 7 — Dashboards and timing (P2)

**Goal**: Staff personal dashboard; company dashboard for CEO/finance/stand-in and root read-only (FR-023 / Research D10); 48h slow list; week-on-week UTC Monday–Sunday (Research D7)

**Independent Test**: Author sees only own figures; finance sees company totals + >48h row + week medians

### Tests for User Story 7 ⚠️

- [X] T057 [P] [US7] Write failing tests for staff vs company aggregates, 48h current-stage aging, week-on-week medians (UTC Mon–Sun) in `apps/api/src/modules/requisitions/__tests__/requisition-dashboard.service.spec.ts`

### Implementation for User Story 7

- [X] T058 [US7] Implement dashboard service (on-read SQL per Research D7) in `apps/api/src/modules/requisitions/requisition-dashboard.service.ts` until T057 passes
- [X] T059 [US7] Expose dashboard endpoints in `apps/api/src/modules/requisitions/controllers/requisition-dashboard.controller.ts`
- [X] T060 [US7] Build staff + company dashboard pages under `apps/agent-registration/src/app/(main)/requisitions/dashboard/` using portal patterns for empty/loading

**Checkpoint**: Dashboard Independent Test green

---

## Phase 10: User Story 8 — Nudge stuck first approval (P3)

**Goal**: Finance nudge with note + email; SMS only if setting on (default off)

**Independent Test**: Nudge with SMS off → note+email, no SMS; with SMS on → SMS also

### Tests for User Story 8 ⚠️

- [X] T061 [P] [US8] Write failing tests for nudge eligibility, SMS gate, refuse when not waiting first in `apps/api/src/modules/requisitions/__tests__/requisition-nudge.service.spec.ts`

### Implementation for User Story 8

- [X] T062 [US8] Implement nudge service in `apps/api/src/modules/requisitions/requisition-nudge.service.ts` until T061 passes
- [X] T063 [US8] Expose POST nudge in `apps/api/src/modules/requisitions/controllers/requisitions.controller.ts`
- [X] T064 [US8] Add nudge UI control for finance on waiting-first detail in `apps/agent-registration/src/app/(main)/requisitions/[id]/page.tsx`

**Checkpoint**: Nudge Independent Test green

---

## Phase 11: Polish & Cross-Cutting Concerns

**Purpose**: Hardening across stories

- [X] T065 [P] Ensure every state-changing path writes activity (draft/file/purpose/submit/withdraw/decide/nudge/setup/payout/notify fail) via `apps/api/src/modules/requisitions/requisition-activity.service.ts`
- [X] T066 [P] Add setup-change activity visibility (finance/CEO/root only) in `apps/api/src/modules/requisitions/requisition-setup.service.ts` and setup/detail reads under `apps/agent-registration/src/app/(main)/requisitions/`
- [X] T067 Run `pnpm lint` from repo root after TS/JS changes and fix issues in touched packages under `apps/api/` and `apps/agent-registration/`
- [X] T068 Execute [quickstart.md](./quickstart.md) smoke + critical negatives; record gaps in `specs/006-staff-requisitions/quickstart.md` (notes section) or a short comment block at top of that file
- [X] T069 [P] Update Swagger/OpenAPI registration for requisition controllers (including purposes) in `apps/api/src/modules/requisitions/requisitions.module.ts` to match `specs/006-staff-requisitions/contracts/openapi.yaml`
- [X] T070 Confirm no virus scan / no Idempotency-Key in v1 per Research D11–D12; document in `apps/api/src/modules/requisitions/README.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: Start immediately
- **Foundational (Phase 2)**: Depends on Setup — **BLOCKS** all stories
- **US1 → US2 → US3**: Natural money path (MVP = US1; usable finance loop = US1–US3)
- **US4**: Can start after US1 (lists); best after US2 for status filters
- **US5**: After US2 (routing) + foundational setup
- **US6**: After US2 notify hooks
- **US7**: After US2/US3 timestamps exist
- **US8**: After US2 waiting-first state
- **Polish**: After desired stories

### User Story Dependencies

| Story | Depends on | Independently testable after |
|-------|------------|------------------------------|
| US1 | Foundation | Draft/submit/files |
| US2 | US1 (+ foundation) | Decisions on submitted lines |
| US3 | US2 | Payout on finance-approved |
| US4 | US1 | List RBAC (statuses richer after US2) |
| US5 | US2 + setup | Unavailable / own-request paths |
| US6 | US2 + notify | Email confirm tokens |
| US7 | US2/US3 timestamps | Dashboards |
| US8 | US2 | Nudge |

### Parallel Opportunities

- Phase 1: T002–T006 in parallel
- Phase 2 tests: T007–T010 in parallel; later T014–T016 in parallel after schema
- US1: T029a (purposes API) after T014; can parallel T029 files/CRUD once module wired
- Within a story: marked `[P]` test files and UI stubs in parallel with unrelated API files
- After foundation: US4 UI scaffolding can proceed alongside US2 API if contracts stable

---

## Parallel Example: User Story 1

```bash
# Tests first (parallel):
Task: T024 draft.spec.ts
Task: T025 submit.spec.ts

# Then API, then UI:
Task: T027 requisition.service.ts
Task: T030 compose UI (after T029 or with mocked client)
```

---

## Implementation Strategy

### MVP First (User Story 1)

1. Phase 1 + Phase 2  
2. Phase 3 US1 → validate Independent Test  
3. Demo draft/submit/files  

### Recommended first shippable finance loop

US1 + US2 + US3 (+ US4 lists), then US5–US8.

### Incremental Delivery

1. Foundation ready  
2. US1 MVP  
3. US2 approvals  
4. US3 payout  
5. US4 visibility  
6. US5–US8 in priority order  

---

## Notes

- [P] = different files, no incomplete dependency  
- Quote constraints from data-model in implementations: `amountKes` whole int > 0; files ≤10 and ≤10MB; MIME pdf/jpeg/png/webp; lines soft max 20; pageSize 15  
- Never `prisma db push`  
- Portal empty/loading/a11y/mobile/toasts = existing portal patterns (Spec Assumptions)  
- Format validation: all tasks use `- [ ] Tnnn ...` with paths  
