# Implementation Plan: Staff Requisitions and Reimbursements

**Branch**: `006-staff-requisitions` | **Date**: 2026-12-10 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/006-staff-requisitions/spec.md`

**Related**: [research.md](./research.md), [data-model.md](./data-model.md), [quickstart.md](./quickstart.md), [contracts/openapi.yaml](./contracts/openapi.yaml)

**Intake note**: Research D1–D12 are **accepted defaults** in [research.md](./research.md). Foundational and story tasks implement those choices (no open discuss gates).

## Summary

Add a staff **requisition / reimbursement** module to the agent-registration portal and internal API: multi-line submissions, scheme + purpose per line, draft/withdraw/resubmit, line-by-line CEO (or named manager) then finance approval, manual M-Pesa/cheque payout recording, role-scoped lists and dashboards, email action links with confirm-on-page, nudges (SMS optional), and durable activity logging. Files live in private Supabase bucket `requisition-documents`; downloads after RBAC via **short-lived signed URLs** (see research R4 / D1–D2).

## Technical Context

**Language/Version**: TypeScript 5.3.x, Node.js >= 18  

**Primary Dependencies**: NestJS 11.x (`apps/api`), Prisma 6.x, Supabase Auth + Storage (service role), existing messaging outbox/SMTP/SMS, Next.js (`apps/agent-registration`)  

**Storage**: PostgreSQL via Prisma migrations; Supabase Storage bucket `requisition-documents` (private); local filesystem mirror in development (messaging pattern)  

**Testing**: Jest TDD for API domain under `apps/api/src/modules/requisitions/__tests__/`. UI via Independent Tests + [quickstart.md](./quickstart.md)  

**Target Platform**: Linux API (Fly.io), staff web portal  

**Project Type**: Monorepo (pnpm + turbo) — API + agent-registration  

**Performance Goals**:
- List/filter pages (15/page) feel interactive under normal staff load  
- Dashboard aggregates for a month of company volume return without blocking the API (on-read SQL per accepted D7 unless perf forces cache)  
- File upload ≤ 10 MB × ≤ 10 files per submission  

**Constraints**:
- Prisma migrations only; UTC dates/times  
- Standardized errors (`status`, `ValidationException`, existing `ErrorCodes`, correlation IDs)  
- RLS on new public tables; no open Storage policies for anon/authenticated  
- Roles: `requisition` visible on BA UI; `ceo` / `finance` hidden; CEO ≠ finance person  
- Create requires `requisition` role even for CEO/finance  
- Mail/SMS failure must not roll back domain actions; activity-log write failure must roll back  
- System settings keys for SMS nudge / setup must sync MessagingSettingsSnapshot if stored there  

**Scale/Scope**: Company staff volume (tens–hundreds of submissions/month initially); company-wide CEO/finance visibility; no partner filter

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Gate | Status |
|------|--------|
| API-first REST on internal API | Pass — OpenAPI contracts for requisitions |
| Prisma migrations; UTC | Pass — new tables via migrate |
| Standardized errors + correlation IDs | Pass |
| RBAC | Pass — new roles + root read rules |
| Supabase RLS / no open Data API policies | Pass — tables + private bucket |
| Sentry / observability | Pass — activity trail + failed sends logged |
| Lint after TS/JS | Pass — required in implement tasks |
| System settings snapshot sync | Pass — if new snapshot keys added |

**Post-design re-check**: Design reuses Nest modules, Prisma, messaging send path, Supabase Storage signed URLs, and portal RBAC. Sibling activity table (accepted D3) must preserve RLS and avoid `FORCE RLS`. No unjustified new datastores beyond that table.

## Project Structure

### Documentation (this feature)

```text
specs/006-staff-requisitions/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── openapi.yaml
├── checklists/
│   └── requirements.md
└── tasks.md             # /speckit-tasks (not this command)
```

### Source Code (repository root)

```text
apps/api/
├── prisma/
│   ├── schema.prisma
│   └── migrations/                 # requisitions + roles/settings as needed
└── src/
    ├── utils/roles.util.ts         # AppRoles: requisition, ceo, finance
    ├── modules/requisitions/
    │   ├── requisitions.module.ts
    │   ├── requisition.service.ts
    │   ├── requisition-approval.service.ts
    │   ├── requisition-payout.service.ts
    │   ├── requisition-dashboard.service.ts
    │   ├── requisition-storage.service.ts
    │   ├── requisition-activity.service.ts
    │   ├── requisition-notify.service.ts
    │   ├── controllers/…
    │   ├── dto/…
    │   └── __tests__/…
    └── modules/messaging/…         # enqueue templates / SMS nudge setting

apps/agent-registration/
└── src/
    ├── lib/supabase.ts             # ROLES
    ├── lib/api.ts                  # client helpers
    └── app/(main)/…/requisitions/  # lists, detail, compose, dashboards, setup, email-confirm
```

**Structure Decision**: Feature module on the API + portal routes in agent-registration, consistent with messaging campaigns.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Dual-path first approval (CEO + named manager) | Spec unavailable window | Single company stand-in — rejected by product |
| Sibling activity table (D3) | Spec requires durable trail for non-customer entities without reshaping policy/customer status changes | Console logs — not auditable; extending `EntityStatusChange` — FK/risk to existing flows |

## Implementation phasing (guidance for `/speckit-tasks`)

1. Schema + roles + purposes + setup settings  
2. Draft/submit/withdraw + files (signed URL download)  
3. Line approval + email confirm pages  
4. Finance payout + ready-to-pay  
5. Lists/filters + dashboards + nudge + activity read UI  
6. Edge cases (CEO/finance own requests, unavailable window)

Accepted D1–D12 are baked into foundational/story tasks in [tasks.md](./tasks.md) (no discuss/spike gates).
