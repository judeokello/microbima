# UX Requirements Quality Checklist: Staff Requisitions and Reimbursements

**Purpose**: Validate completeness, clarity, and consistency of portal UX requirements (nav, compose, lists, dashboards, email-confirm, setup)  
**Created**: 2026-12-10  
**Feature**: [spec.md](../spec.md) · [plan.md](../plan.md) · [research.md](../research.md) · [quickstart.md](../quickstart.md)  
**Depth**: Standard · **Audience**: Author (self-review)  
**Focus**: UX

**Review Ownership**: Mark an item `[x]` only when you determine the requirements-quality criterion is satisfied. `[x]` does not mean implementation is complete.

## Requirement Completeness

- [x] CHK001 Is portal information architecture specified (top-level Requisitions nav)? [Completeness, Research D8, Spec User Stories]
- [x] CHK002 Are staff vs company dashboard contents enumerated (counts, totals, queues, 48h list, week-on-week timing)? [Completeness, Spec §FR-023, User Story 7]
- [x] CHK003 Are list types specified (waiting first, approved, waiting finance, declined, all, ready-to-pay) with page size 15? [Completeness, Spec §FR-019, User Story 4]
- [x] CHK004 Are compose requirements complete for type (requisition vs reimbursement), lines, scheme inactive badge/warning, purpose add dialog, needed-by, files? [Completeness, Spec §FR-002–§FR-006, User Story 1]
- [x] CHK005 Are draft, withdraw, and post-decline correct/resubmit flows specified for the author? [Completeness, Spec §FR-011, §FR-013]
- [x] CHK006 Are email-confirm page requirements defined (pre-select, per-line change, confirm, decline notes)? [Completeness, Spec §FR-021, User Story 6]
- [x] CHK007 Are setup-screen capabilities split clearly (finance full vs stand-in unavailable-only)? [Completeness, Spec §FR-016, §FR-017, User Story 5]
- [x] CHK008 Are inactive-scheme flags required on author form, lists, detail, and reviewer views? [Completeness, Spec §FR-004, User Story 1 & 4]
- [x] CHK009 Is the finance-only ready-to-pay / payout entry surface specified as distinct from other lists? [Completeness, Spec §FR-018, §FR-019, User Story 3]
- [x] CHK010 Are nudge UX requirements defined (note + email; SMS gated by setting)? [Completeness, Spec §FR-024, User Story 8]

## Requirement Clarity

- [x] CHK011 Is “prominent” inactive-scheme indication clear enough for both author warning and reviewer flag, or still only qualitative? [Clarity, Spec §FR-004]
- [x] CHK012 Are dashboard “latest submissions” and company breakdown widgets specific enough to design without inventing extra metrics? [Clarity, Spec §FR-023]
- [x] CHK013 Is behaviour when a mixed approved+declined submission appears on both lists stated clearly for list UX? [Clarity, Spec §FR-019]
- [x] CHK014 Is the email confirm experience specified for signed-out users (login then land on confirm)? [Clarity, Spec §FR-021, User Story 6]
- [x] CHK015 Are empty-state requirements defined for staff with no submissions and empty company queues? [Clarity, Gap] — **portal conventions** (Spec Assumptions 2026-12-10)
- [x] CHK016 Are loading/error presentation requirements for list/dashboard/file upload defined, or intentionally left to portal conventions? [Clarity, Gap / Assumption] — **portal conventions**

## Requirement Consistency

- [x] CHK017 Do staff-only vs company-wide visibility rules stay consistent between lists and dashboards? [Consistency, Spec §FR-019, §FR-023]
- [x] CHK018 Do finance stand-in dashboard rights match company list rights while excluding payout entry? [Consistency, Spec §FR-017, §FR-023, Research D10]
- [x] CHK019 Does root company list/dashboard read-only UX (Research D10) align with FR-019/FR-023/FR-026 without implying payout controls? [Consistency, Spec §FR-019, §FR-023, Research D10]
- [x] CHK020 Are reimbursement-required vs requisition-optional file rules consistent on the compose/submit UX? [Consistency, Spec §FR-006]

## Scenario & Edge Coverage

- [x] CHK021 Are UX requirements defined when CEO unavailable forces the named-approver picker (and when it is hidden)? [Coverage, Spec §FR-016, User Story 5]
- [x] CHK022 Are UX requirements defined for “can no longer be actioned” when opening stale email links? [Coverage, Spec §FR-011, §FR-021]
- [x] CHK023 Are UX requirements defined when the 10-file or 20-line soft cap blocks further input? [Coverage, Spec §FR-006, Research D6]
- [x] CHK024 Are UX requirements defined for concurrent first-wins (second actor sees line already decided)? [Coverage, Spec §FR-027, §FR-016, §FR-017]
- [x] CHK025 Are requirements defined for showing decline notes on author lists/dashboard rows? [Coverage, Spec §FR-023, User Story 7]
- [x] CHK026 Are accessibility or keyboard requirements for compose/approve dialogs intentionally unspecified (portal default)? [Coverage, Gap / Assumption] — **portal conventions**

## Acceptance Criteria Quality

- [x] CHK027 Can SC-001 (draft+submit under 5 minutes) be used as a UX acceptance bar without extra UI inventiveness? [Measurability, Spec §SC-001]
- [x] CHK028 Can SC-002 (email link to confirm under 2 minutes when signed in) guide confirm-page simplicity? [Measurability, Spec §SC-002]
- [x] CHK029 Can SC-003 (staff isolation + finance filters) validate list/filter UX completeness? [Measurability, Spec §SC-003]
- [x] CHK030 Can SC-006 (48h slow list + week-on-week) validate dashboard timing UX without unspecified charts? [Measurability, Spec §SC-006, Research D7]

## Ambiguities, Assumptions & Gaps

- [x] CHK031 Are mobile/responsive layout requirements for compose and approve intentionally deferred to existing portal patterns? [Assumption, Gap] — **portal conventions**
- [x] CHK032 Is visual hierarchy for inactive-scheme callouts on the company dashboard specified beyond “called out”? [Ambiguity, Spec §FR-023] — **portal conventions** (flag required; styling follows portal)
- [x] CHK033 Are copy/label requirements for requisition vs reimbursement radio and payout method (M-Pesa vs cheque) fields left to implementer wording? [Assumption]
- [x] CHK034 Are notification preferences (in-app toast vs silent after actions) unspecified by design? [Gap] — **portal conventions**

## Notes

- Requirements-quality only; not a UI test script or visual design review.
- **Author-assisted review 2026-12-10**: Evaluated against `spec.md`, `research.md` (D1–D12), and User Stories. Initially **28/34**; after author accepted portal patterns for the six polish items, **34/34** pass.
- CHK015, CHK016, CHK026, CHK031, CHK032, CHK034: intentionally use existing agent-registration portal patterns (recorded in Spec Assumptions).
- CHK011: FR-004 requires inactive **badge** + **warning** (enough without pixel specs).
- CHK023: 10-file refuse is in spec; 20-line soft cap is Research D6 (accepted).
- CHK033: field *meanings* are specified; exact labels can follow portal tone.
