# Data Model: Staff Requisitions and Reimbursements

**Branch**: `006-staff-requisitions`  
**Date**: 2026-12-10  
**Spec**: [spec.md](./spec.md)  
**Research**: [research.md](./research.md)

## Overview

One submission header (requisition or reimbursement), many lines, optional files, at most one payout, approval-setup configuration, shared purposes, and durable activity entries. Amounts are whole KES integers.

Activity storage is **accepted D3**: sibling table `requisition_activity_events` (logical fields below) with a shared activity service façade. Policy/customer rows stay on `EntityStatusChange`.

## Enums (logical)

### SubmissionType
`REQUISITION` | `REIMBURSEMENT`

### SubmissionStatus (derived and/or stored)
Useful stored statuses for listing (exact enum naming at implement):

| Value | Meaning |
|-------|---------|
| `DRAFT` | Editable; no short number emails |
| `PENDING_FIRST_APPROVAL` | Submitted; ≥1 line awaiting first decision |
| `PENDING_FINANCE` | ≥1 line awaiting finance; none awaiting first |
| `READY_TO_PAY` | ≥1 finance-approved line; no line awaiting any decision |
| `PAID` | Payout recorded; closed |
| `WITHDRAWN` | Returned to draft from submitted (may map back to `DRAFT`) |

List filters **approved** / **declined** are based on line outcomes (a submission can appear on both).

### LineDecision
`PENDING` | `APPROVED` | `DECLINED`

### PayoutMethod
`MPESA` | `CHEQUE`

---

## Entities

### 1) RequisitionPurpose

| Field | Type | Notes |
|-------|------|--------|
| `id` | UUID / serial | |
| `name` | string | Display spelling (first writer) |
| `nameNormalized` | string | Unique: trim + lower-case |
| `isActive` | boolean | Operator retires via DB flag |
| `createdAt` / `createdBy` | | |

Validation: empty after trim refused; duplicate normalized → reuse existing.

---

### 2) RequisitionSubmission

| Field | Type | Notes |
|-------|------|--------|
| `id` | UUID PK | Storage folder id |
| `shortNumber` | string? | `RQ-YYYY-####` at first submit; unique |
| `type` | SubmissionType | Immutable after create (or only while DRAFT — prefer immutable once set) |
| `status` | enum | See above |
| `authorUserId` | UUID | Supabase user id |
| `neededByDate` | date? | Past allowed |
| `namedFirstApproverUserId` | UUID? | Required when CEO unavailable at submit (staff/finance-own cases) |
| `schemeInactiveAny` | boolean? | Denormalized helper for dashboards (optional) |
| `submittedAt` | timestamptz? | |
| `firstApprovalCompletedAt` | timestamptz? | When no lines remain pending first |
| `financeApprovalCompletedAt` | timestamptz? | When no lines remain pending finance |
| `paidAt` | timestamptz? | From payout |
| `createdAt` / `updatedAt` | timestamptz | UTC |

Relations: lines, files, payout?, nudges?, activity.

Indexes: `(authorUserId, createdAt desc)`, `(status, submittedAt)`, `(shortNumber)`, filters by scheme/purpose via line joins.

---

### 3) RequisitionLine

| Field | Type | Notes |
|-------|------|--------|
| `id` | UUID PK | |
| `submissionId` | UUID FK | |
| `amountKes` | int | > 0, whole shillings |
| `purposeId` | FK | |
| `description` | string | Required non-empty |
| `schemeId` | int FK → schemes | |
| `schemeNameAtSubmit` | string? | Snapshot at submit |
| `schemeInactiveAtSubmit` | boolean? | Snapshot at submit |
| `firstDecision` | LineDecision | default PENDING |
| `firstDecisionBy` | UUID? | |
| `firstDecisionAt` | timestamptz? | |
| `firstDeclineNote` | string? | Required if DECLINED |
| `financeDecision` | LineDecision | default PENDING until eligible |
| `financeDecisionBy` | UUID? | |
| `financeDecisionAt` | timestamptz? | |
| `financeDeclineNote` | string? | |
| `sortOrder` | int | |

Rules:
- Finance decisions only after first APPROVED.
- Edit of approved line clears both decisions and returns to first pending.
- Declined line correction → first PENDING again.

---

### 4) RequisitionFile

| Field | Type | Notes |
|-------|------|--------|
| `id` | UUID PK | Object name in storage |
| `submissionId` | UUID FK | |
| `originalFileName` | string | Label only |
| `mimeType` | string | pdf/jpeg/png/webp |
| `sizeBytes` | int | ≤ 10_485_760 |
| `storageBucket` | string | `requisition-documents` |
| `storagePath` | string | `{submissionId}/{fileId}` |
| `createdAt` / `createdBy` | | |

Constraints: ≤ 10 files per submission. Reimbursement: ≥ 1 file at submit.

---

### 5) RequisitionPayout

| Field | Type | Notes |
|-------|------|--------|
| `id` | UUID PK | |
| `submissionId` | UUID unique FK | One payout |
| `method` | PayoutMethod | |
| `amountKes` | int | Sum of finance-approved lines |
| `paidAt` | timestamptz | |
| `payeeName` | string | Staff or supplier |
| `mpesaReference` | string? | M-Pesa |
| `mpesaPhone` | string? | M-Pesa |
| `chequeNumber` | string? | Cheque |
| `chequeDate` | date? | Date written on cheque |
| `recordedBy` | UUID | Finance user only |
| `createdAt` | timestamptz | |

---

### 6) RequisitionApprovalSetup

Logical singleton (table row id=1 or system_settings keys):

| Field | Notes |
|-------|--------|
| `financeStandInUserId` | Not CEO; not finance role holder |
| `ceoOwnFirstApproverUserId` | Not finance |
| `financeOwnSecondApproverUserId` | Not finance |
| `ceoUnavailable` | boolean and/or `ceoUnavailableFrom` / `ceoUnavailableTo` |
| `smsNudgeEnabled` | default false |

---

### 7) RequisitionNudge

| Field | Notes |
|-------|--------|
| `id` | UUID |
| `submissionId` | FK |
| `createdBy` | Finance user |
| `targetUserId` | Who owes first decision |
| `note` | text |
| `emailSent` / `smsSent` / failures | |
| `createdAt` | |

---

### 8) Activity entry (`requisition_activity_events`)

| Field | Notes |
|-------|--------|
| `id` | |
| `entityType` | e.g. REQUISITION_SUBMISSION / LINE / SETUP / NOTIFICATION |
| `submissionId` | nullable for setup |
| `lineId` | nullable |
| `actorUserId` | |
| `fromState` / `toState` | strings |
| `reason` | nullable |
| `correlationId` | |
| `metadata` | JSON optional |
| `createdAt` | |

Must be written in the same transaction as the domain change when practical; failure aborts the action.

**Final Implementation**: Prisma model `RequisitionActivityEvent` maps to table `requisition_activity_events` with shared façade service pattern.

---

## State transitions (submission)

```text
DRAFT --submit--> PENDING_FIRST_APPROVAL
PENDING_FIRST_APPROVAL --withdraw--> DRAFT
PENDING_FIRST_APPROVAL --all first decided; some finance pending--> PENDING_FINANCE
PENDING_FINANCE --all finance decided; ≥1 approved--> READY_TO_PAY
READY_TO_PAY --payout--> PAID (terminal)
```

Partial declines leave mixed list membership. Resubmitted declined lines re-enter first-approval pending without reopening locked approved lines.

## RBAC matrix (summary)

| Capability | requisition | ceo | finance | finance stand-in | root | named first approver |
|------------|:-----------:|:---:|:-------:|:----------------:|:----:|:--------------------:|
| Create/edit own drafts | Y | only if also requisition | only if also requisition | if requisition | N* | if requisition |
| Company lists / filters / company dashboard | N | Y | Y | Y | read-only Y | named only |
| First approve | N | Y† | N | N | N | Y† |
| Finance approve | N | N | Y | Y | N | N |
| Record payout | N | N | Y | N | N | N |
| Setup names | N | N | Y | N | N | N |
| CEO unavailable switch | N | N | Y | Y | N | N |
| Company dashboard | N | Y | Y | Y | D10 | N |
| Activity on open submission | if can open | Y | Y | Y | Y | if can open |
| Setup activity | N | Y | Y | N‡ | Y | N |

\* Root opens all submissions/files/activity without approve/pay/setup unless roles also held.  
† Self-approval forbidden; first-wins if both CEO and named manager.  
‡ Stand-in may change unavailable window only; whether they see setup activity — default: finance/CEO/root only per FR-026.

## Validation highlights

- Whole-shilling amounts > 0  
- Reimbursement files ≥ 1 at submit; max 10 files; MIME + 10 MB  
- Decline note required per declined line  
- Payout blocked while any line awaiting decision  
- CEO and finance roles cannot be the same user  
- Purpose uniqueness on normalized name  
