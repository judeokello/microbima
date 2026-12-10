# Staff Requisitions and Reimbursements Module

## Overview

The requisitions module enables staff with the `requisition` role to request funds (requisitions) or reimbursement for money already spent (reimbursements). Each submission contains one or more line items, each tied to a scheme, purpose, amount, and description.

## Approval Workflow

1. **Submit**: Author creates and submits a requisition/reimbursement
2. **First Approval**: CEO (or named manager when CEO unavailable) approves/declines each line
3. **Finance Approval**: Finance user or stand-in approves/declines lines that passed first approval
4. **Payout**: Finance user (not stand-in) records M-Pesa or cheque payout details

## Key Features

- **Multi-line submissions** with per-line approval
- **File attachments** (required for reimbursements, optional for requisitions)
- **Flexible routing** when CEO is unavailable
- **Email action links** that pre-select decisions but require confirm before saving
- **Activity audit trail** for all state changes
- **Dashboard views** (personal for staff, company-wide for CEO/finance/stand-in/root)
- **Nudge capability** for finance to remind first approvers
- **Scheme inactive tracking** at submission time

## Roles

### `requisition`
- Create drafts and submit requisitions/reimbursements
- View own submissions
- Withdraw before first decision
- Edit and resubmit declined lines

### `ceo`
- First approver for most submissions
- View all company submissions
- Access company dashboard
- Cannot be same person as `finance`

### `finance`
- Second approver after CEO
- Record payouts (finance user only, not stand-in)
- Configure approval setup
- Nudge stuck first approvals
- View company dashboard

### Finance stand-in
- Named in setup (not CEO, not finance role holder)
- Approve lines (first or finance stage depending on setup)
- Cannot record payouts
- Can only change CEO unavailability in setup

### `root`
- Read-only company dashboard
- View all submissions and activity
- Cannot approve, payout, or change setup without also holding those roles

## Endpoints

### Submissions

- `POST /requisitions` - Create draft
- `GET /requisitions` - List submissions (filtered by role)
- `GET /requisitions/:id` - Get submission details
- `PATCH /requisitions/:id` - Update draft
- `DELETE /requisitions/:id` - Delete draft
- `POST /requisitions/:id/submit` - Submit for approval
- `POST /requisitions/:id/withdraw` - Withdraw before decisions
- `POST /requisitions/:id/decide` - Approve/decline lines
- `POST /requisitions/:id/payout` - Record payout (finance only)
- `POST /requisitions/:id/nudge` - Nudge first approver (finance only)

### Files

- `POST /requisitions/:id/files` - Upload file
- `GET /requisitions/:id/files` - List files
- `DELETE /requisitions/:id/files/:fileId` - Remove file (draft only)
- `GET /requisitions/:id/files/:fileId/download` - Get signed download URL

### Purposes

- `GET /requisition-purposes` - List active purposes
- `POST /requisition-purposes` - Create new purpose (dedupe by name)

### Setup

- `GET /requisition-setup` - Get approval setup
- `PUT /requisition-setup` - Update setup (finance full; stand-in CEO-unavailable only)

### Dashboard

- `GET /requisition-dashboard?scope=staff` - Personal dashboard
- `GET /requisition-dashboard?scope=company` - Company dashboard (CEO/finance/stand-in/root)

### Action Tokens

- `GET /requisitions/action/:token` - View action details (GET is no-op)
- `POST /requisitions/action/:token/confirm` - Confirm decisions from email link

## Data Model

### Key tables

- `requisition_submissions` - Top-level submission
- `requisition_lines` - Individual line items
- `requisition_files` - File attachments
- `requisition_purposes` - Shared purpose library
- `requisition_payout` - Payout record (one per submission)
- `requisition_approval_setup` - Singleton setup row
- `requisition_activity_events` - Audit trail
- `requisition_action_tokens` - One-time email action tokens
- `requisition_nudges` - Nudge records

## Validation Rules

### Amounts
- Whole Kenyan shillings only (no cents)
- Must be > 0
- Stored as integer `amountKes`

### Files
- Max 10 files per submission
- Max 10 MB per file
- Supported MIME: `application/pdf`, `image/jpeg`, `image/png`, `image/webp`
- Reimbursements require ≥1 file

### Lines
- Soft cap: 20 lines per submission
- Each line needs: amount, purpose, description, scheme

### Purposes
- Normalized: trimmed, case-insensitive dedupe
- First spelling wins

### Roles
- CEO ≠ finance (same person cannot hold both)
- Stand-in ≠ CEO and ≠ finance role holder

## Storage

### File storage
- Private bucket: `requisition-documents`
- Path: `{submissionId}/{fileId}`
- Download via short-lived signed URL (~5 min)
- No public or anonymous access

## Notifications

### Email templates
- Submit confirmation (author)
- Action required (approvers, with Approve/Decline links)
- Decision notification (author)
- Ready to pay (finance user only)
- Nudge (first approver)

### Email action links
- Open submission with pre-selected decisions
- Nothing saved until user presses Confirm
- Stale/withdrawn/used tokens show error without changing record

### SMS
- Nudges include SMS only if `smsNudgeEnabled` is true (default false)
- Mail failure does not roll back domain actions (FR-022)

## Activity Audit

All state-changing actions are logged to `requisition_activity_events`:
- Draft create/edit/delete
- File upload/remove
- Purpose create
- Submit/withdraw
- Approve/decline (each line)
- Payout
- Nudge
- Setup changes (visible to finance/CEO/root only)
- Notification attempts (success or failure)

## Dashboards

### Staff dashboard
- Own submissions only
- Counts and totals by status
- Recent submissions with status/purpose/scheme

### Company dashboard
- CEO/finance/stand-in/root access
- Company-wide aggregates
- Slow items (>48h in current stage)
- Week-on-week medians (UTC Monday–Sunday):
  - Time to first approval
  - Time to finance approval
  - Time to payout

## Scheme Inactive Tracking

- All schemes (active or inactive) can be chosen
- UI shows inactive badge and warning before submit
- `schemeInactiveAtSubmit` flag recorded at submission time
- Flag persists even if scheme is later reactivated
- Visible on lists and detail views

## Security & Authorization

### RBAC matrix

| Action | Author | CEO | Finance | Stand-in | Root |
|--------|--------|-----|---------|----------|------|
| Create draft | ✓ | — | — | — | — |
| View own | ✓ | — | — | — | — |
| View company | — | ✓ | ✓ | ✓ | ✓ (read-only) |
| First approve | — | ✓ | — | ✓* | — |
| Finance approve | — | — | ✓ | ✓ | — |
| Record payout | — | — | ✓ | ✗ | — |
| Nudge | — | — | ✓ | ✓ | — |
| Edit setup | — | — | ✓ | ✓** | — |
| View activity | ✓ (own) | ✓ (all) | ✓ (all) | ✓ (all) | ✓ (all) |

\* When named or in stand-in capacity  
\*\* Stand-in can only change CEO unavailability fields

## Not Included in v1

- **Virus scanning**: Files are accepted without virus scan (Research D11)
- **Idempotency-Key**: Not required; first-wins concurrency is sufficient (Research D12)
- **In-platform M-Pesa disbursement**: Finance records payout details manually; actual transfer comes later

## Technical Notes

- Prisma migrations only (never `db push`)
- RLS enabled on all public tables (bypassed by NestJS/Prisma with service role)
- UTC for all date/time operations
- Activity writes in same transaction as domain action (rollback together)
- Action token GET is no-op (SC-005 style)
- Weekly stats use UTC Monday–Sunday
- Dashboard aggregates computed on-read (no cache)
- File download: authorize on API, then issue signed URL
- Purposes shared across all companies

## Related Documentation

- Spec: `specs/006-staff-requisitions/spec.md`
- Research: `specs/006-staff-requisitions/research.md`
- Data model: `specs/006-staff-requisitions/data-model.md`
- OpenAPI: `specs/006-staff-requisitions/contracts/openapi.yaml`
- Quickstart: `specs/006-staff-requisitions/quickstart.md`
