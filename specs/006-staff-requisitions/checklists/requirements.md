# Specification Quality Checklist: Staff Requisitions and Reimbursements

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-12-09
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

- Reviewed against the agreed requisition discussion on 2026-12-09. No [NEEDS CLARIFICATION] markers. Checklist items pass.
- The private store name `requisition-documents`, the 10 MB limit, the allowed file types, and the path rule (submission id and file id only) stay in the spec because those buckets already exist on staging and production and the path was agreed. They are operating constraints, not a choice of language or framework.
- Partial approval and a single payout are reconciled by closing the payout only when every line is either finance-approved or still declined and not sent back. That rule is stated in FR-018 and in Assumptions.
- This review added the approved list, the setup-screen permissions, finance’s own request while the CEO is away, per-line confirm from email, per-line decision times, the 48-hour clock on the current stage, and acceptance of a past needed-by date.
- FR-026 records that every state-changing action and every notification is written to the existing activity log. Reads are not logged. The current status-change record cannot store a requisition as-is, so the assumption tells planning to extend that log rather than start another.
- Clarify session 2026-12-10: activity-log readers (submission openers + finance/CEO/root for setup), whole-shilling amounts, first-wins for finance and stand-in, mail failure does not roll back actions, cheque date = date written on cheque plus paid at.
- Clarify session 2026-12-10 (continued): CEO and finance must be different people; create requires the requisition role; root can open every submission without approve/pay/setup rights; finance stand-in sees the company dashboard; max 10 files per submission.
