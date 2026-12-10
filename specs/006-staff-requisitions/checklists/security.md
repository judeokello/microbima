# Security Requirements Quality Checklist: Staff Requisitions and Reimbursements

**Purpose**: Validate completeness, clarity, and consistency of security, authorization, file protection, and email-action requirements  
**Created**: 2026-12-10  
**Feature**: [spec.md](../spec.md) · [plan.md](../plan.md) · [research.md](../research.md) · [contracts/openapi.yaml](../contracts/openapi.yaml)  
**Depth**: Standard · **Audience**: Author (self-review)  
**Focus**: Security (+ related authz/privacy)

**Review Ownership**: Mark an item `[x]` only when you determine the requirements-quality criterion is satisfied. `[x]` does not mean implementation is complete.

## Requirement Completeness

- [x] CHK001 Are create vs view/approve capabilities specified for users who hold CEO or finance without the requisition role? [Completeness, Spec §FR-001, §FR-020]
- [x] CHK002 Are requirements stated that CEO and finance roles must not appear on the account-registration role list? [Completeness, Spec §FR-020]
- [x] CHK003 Is the rule that CEO and finance must be different people documented as an enforceable assignment constraint? [Completeness, Spec §FR-020]
- [x] CHK004 Are self-approval prohibitions defined for authors who are also approvers? [Completeness, Spec §FR-014]
- [x] CHK005 Are file privacy requirements complete: private bucket, no public URL, path without PII, download only after sign-in and RBAC? [Completeness, Spec §FR-007, §FR-008, §SC-008]
- [x] CHK006 Are email Approve/Decline requirements explicit that GET/open must not mutate state (scanner-safe)? [Completeness, Spec §FR-021, §SC-005]
- [x] CHK007 Are root-user read rights and the explicit denial of approve/payout/setup from root-alone documented? [Completeness, Spec §FR-019, §FR-026, §SC-009]
- [x] CHK008 Are activity-log write-failure requirements defined so actions cannot complete without an audit entry? [Completeness, Spec §FR-026]
- [x] CHK009 Are Storage policy expectations (no anon/authenticated policies) stated relative to the private bucket? [Completeness, Spec Assumptions, Plan Constitution Check]
- [x] CHK010 Are who-may-record-payout vs who-may-finance-approve (finance stand-in) distinguished? [Completeness, Spec §FR-017, §FR-018]

## Requirement Clarity

- [x] CHK011 Is “named first approver” eligibility unambiguous (requisition role; not author; not finance; not second-approver on same submission)? [Clarity, Spec §FR-016]
- [x] CHK012 Is setup-change activity visibility limited clearly to finance, CEO, and root (not stand-in by default)? [Clarity, Spec §FR-026]
- [x] CHK013 Is signed-download intent clear enough that browsers must not use a permanent public object URL? [Clarity, Spec §FR-008, Research R4/D1–D2]
- [x] CHK014 Is “company-wide / no partner filter” for CEO/finance/root visibility unambiguous? [Clarity, Spec §FR-019, Assumptions]
- [x] CHK015 Are email action-link token requirements specified at product level (must bind user + submission; one-time or equivalent)? [Clarity, Spec §FR-021, Research D4]

## Requirement Consistency

- [x] CHK016 Do file-attachment rules for emails (describe, do not attach) stay consistent with privacy requirements? [Consistency, Spec §FR-007, §FR-021]
- [x] CHK017 Do list/visibility rules for staff vs CEO/finance vs named manager vs root avoid conflicting grants? [Consistency, Spec §FR-019]
- [x] CHK018 Is finance stand-in ≠ CEO / ≠ finance role holder consistent across setup and edge cases? [Consistency, Spec §FR-017, Edge Cases]
- [x] CHK019 Do OpenAPI auth expectations align with role gates described in the spec (create, payout, setup)? [Consistency, contracts/openapi.yaml, Spec §FR-001, §FR-018, §FR-016]

## Scenario & Edge Coverage

- [x] CHK020 Are unauthorized create/list/download/payout attempts required to be refused (not merely hidden in UI)? [Coverage, Spec §FR-001, §FR-008, §FR-018]
- [x] CHK021 Are requirements defined when an email action link is reused after withdraw, decide, or pay? [Coverage, Spec §FR-011, §FR-021]
- [x] CHK022 Are concurrent first-approver (CEO + manager) and finance + stand-in first-wins requirements security-relevant and clear? [Coverage, Spec §FR-027, §FR-016, §FR-017]
- [x] CHK023 Are customer-role exclusions from the module stated? [Coverage, Spec §FR-020]
- [x] CHK024 Are requirements defined for failed SMS/email sends not leaking file contents via alternate channels? [Coverage, Spec §FR-021, §FR-022]

## Acceptance Criteria Quality

- [x] CHK025 Can SC-005 (link open without confirm leaves state unchanged) be assessed as a security requirement independently of UI polish? [Measurability, Spec §SC-005]
- [x] CHK026 Can SC-008 (no unauthorized file open / no public link) be objectively assessed from the written requirements? [Measurability, Spec §SC-008]
- [x] CHK027 Can SC-009 (root sees activity/files without approve/pay) be assessed without implementation assumptions? [Measurability, Spec §SC-009]

## Ambiguities, Assumptions & Gaps

- [x] CHK028 Is virus scanning intentionally out of scope and recorded so security reviewers do not assume it? [Assumption, Research D11, Spec Out of Scope]
- [x] CHK029 Are retention/deletion requirements for requisition files intentionally “no auto-delete,” and is that enough for privacy review? [Assumption, Spec §FR-007]
- [x] CHK030 Is the activity-log physical schema locked to sibling table + façade (not reshape EntityStatusChange) while preserving the audit requirement? [Clarity, Research D3, Spec §FR-026]
- [x] CHK031 Are signed-URL TTL / proxy-vs-redirect details allowed to stay deferred without weakening “no public access”? [Assumption, Research D1–D2]

## Notes

- Requirements-quality only; not a penetration test or implementation QA plan.
- **Author-assisted review 2026-12-10**: Evaluated against `spec.md`, `research.md` (D1–D12), `plan.md`, and `contracts/openapi.yaml`. **31/31** items pass requirements quality.
- CHK015 satisfied via FR-021 (confirm-on-page, signed-in, stale links inert) plus Research D4 (opaque one-time tokens).
- CHK028: virus scan is explicit in Research D11; not listed under Spec Out of Scope heading—acceptable as recorded in feature research.
- CHK029: FR-007 “MUST NOT be deleted automatically” is enough as a stated retention stance for this version; longer legal retention policy can stay outside the feature.
- Related product defaults locked in [research.md](../research.md) (D1–D12).
