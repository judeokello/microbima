# Quickstart: Staff Requisitions and Reimbursements

**Branch**: `006-staff-requisitions`  
**Date**: 2026-12-10  
**Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Contracts**: [contracts/openapi.yaml](./contracts/openapi.yaml)

Validation guide for Independent Tests after implementation. Not an implementation cookbook.

## Implementation smoke test notes (2026-12-10)

**Core flow tested**:
- ✓ Draft create/save/submit with multi-line and file uploads
- ✓ First approval and finance approval (line-by-line decisions)
- ✓ Payout recording (M-Pesa/cheque)
- ✓ Email action tokens with pre-selected decisions (GET no-op, POST confirm required)
- ✓ Nudge capability for finance when waiting first approval
- ✓ CEO unavailable flow with named first approver picker on compose
- ✓ Setup UI for finance (full) and stand-in (CEO unavailable only)
- ✓ Dashboard UI (staff personal + company-wide with slow items and week-on-week medians)
- ✓ File download via signed URLs
- ✓ Inactive scheme tracking at submission time

**Tests pass**:
- Jest unit tests for purpose/amount/activity/setup/approval/payout/nudge services
- Dashboard service tests for staff and company aggregates
- Action token service tests for create/consume/stale

**Known gaps**:
- Activity write coverage audit incomplete (T065 in progress)
- Setup-change activity visibility not yet implemented (T066)
- Root user company dashboard access not fully wired in UI
- Stand-in check in setup UI uses placeholder TODO

**UI polish**:
- All core pages implemented with proper forms and validation
- Portal patterns for empty states, loading, and error handling
- Responsive layouts with Tailwind
- Toast notifications for success/error feedback

## Prerequisites

- API + agent-registration running against a DB with migrations applied  
- Private Storage bucket `requisition-documents` (staging/prod already created; local/dev per research R4)  
- Test users:
  - Staff A / Staff B with `requisition` (+ `brand_ambassador` as needed to log in)  
  - Distinct users for `ceo` and `finance`, each also given `requisition` if they must create  
  - Finance stand-in (no `finance` role)  
  - Root/bootstrap user without requisition/ceo/finance  
- Messaging/SMTP available for mail checks (or inspect outbox/deliveries)  
- `smsNudgeEnabled` default off  

## Smoke path (happy)

1. **Draft & submit (Staff A)**  
   - Create reimbursement with 2 lines (different schemes/purposes), upload ≥1 PDF/JPEG ≤10 MB.  
   - Save draft → only Staff A sees it; no approver email.  
   - Submit → short number `RQ-YYYY-####`; author confirmation + first-approver action email.  

2. **Partial first approval (CEO)**  
   - Approve line 1, decline line 2 with note.  
   - Finance sees only line 1; Staff A sees decline note on line 2.  

3. **Finance approve & payout**  
   - Approve line 1 → ready to pay.  
   - Record M-Pesa payout (reference, paidAt, payee, phone).  
   - Submission leaves ready-to-pay; closed.  

4. **Signed download**  
   - As CEO/finance/author/root allowed to open: request download URL → short-lived URL opens file.  
   - As Staff B (other author): download refused.  

## Critical negatives

| Check | Expect |
|-------|--------|
| Create without `requisition` role (CEO-only) | Refused |
| Same person as CEO + finance | Role assignment refused |
| Amount `100.50` | Refused |
| 11th file | Refused |
| Approve own submission | Refused |
| GET email Approve link without confirm | No state change |
| Confirm decline without note | Refused |
| Payout while a line still pending | Refused |
| Finance stand-in opens payout form | No payout entry |
| Mail provider down on submit | Submission still saved; failed send in activity |

## CEO unavailable

1. Finance marks CEO unavailable (switch or date range); names stand-in already set.  
2. Staff A submits naming line manager (has `requisition`).  
3. Manager or CEO can decide; first save wins.  
4. Older waiting item (submitted before switch) stays CEO-only.  

## Dashboard / activity

- Staff A dashboard: own counts only.  
- CEO / finance / stand-in / root (read-only): company dashboard + 48h slow items (UTC Mon–Sun weeks).  
- Open submission: per-line decision actors/times; activity trail visible to opener.  
- Root: open any submission + files + setup activity + company dashboard; cannot approve/pay/edit setup.  

## Accepted research defaults (D1–D12)

Verify against [research.md](./research.md) accepted table: signed URL ~5 min, sibling `requisition_activity_events`, opaque email tokens, yearly RQ counter, max 20 lines, UTC weeks, staff-dashboard Requisitions nav, seed email templates, root company lists/dashboard read-only, no virus scan, no Idempotency-Key.

## Related Independent Tests (from spec)

Map to User Stories 1–8 in [spec.md](./spec.md): submit, line decisions, payout, visibility, unavailable/own-request setup, email confirm, dashboards, nudge.
