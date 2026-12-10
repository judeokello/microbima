# Feature Specification: Staff Requisitions and Reimbursements

**Feature Branch**: `006-staff-requisitions`

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "Staff requisition and reimbursement module. Any portal user with the requisition role can itemize a request for funds or a reimbursement of money already spent, tie each line to a scheme and a purpose, and send it through CEO (or a named stand-in) approval and then finance approval. Finance records the payout by hand. Actual M-Pesa disbursement from this platform comes later."

## Clarifications

### Session 2026-12-09

- Q: Can one submission mix several lines? → A: Yes. Each line has its own amount, purpose, scheme, and description.
- Q: Is approval of the whole submission or of each line? → A: Each line is approved or declined on its own. Approved lines move forward. A declined line stays with the author. The submission is fully approved at a stage only when every line has been approved at that stage.
- Q: Must both approvers write a decline note? → A: Only the person who declines that line writes the note. If the first approver declines, finance does not add a note.
- Q: Who approves the CEO’s own request, and finance’s own request? → A: Named in advance on a setup screen. The CEO’s first approver cannot be finance. Finance’s own request is first approved by the CEO (or the named line manager if the CEO is unavailable), then by a nominated person who is not finance.
- Q: How does CEO unavailability work? → A: Finance, or the finance stand-in, turns it on with a switch or a date range. There is no company-wide stand-in chosen ahead of time. Each new submission during that window must name its own approver (typically the requester’s line manager). The CEO can still approve those submissions. Submissions already waiting stay with the CEO only. The named person sees only submissions that named them.
- Q: Where do CEO and finance roles appear? → A: Both roles exist with the other portal roles, and they are hidden on the account-registration role list. An operator assigns them directly in the account store. The requisition role is visible on that list.
- Q: Can finance record a manual payout before M-Pesa disbursement exists? → A: Yes. One payment per submission, for the sum of lines finance approved, by M-Pesa or by cheque. Only the real finance user enters those details. The finance stand-in may approve and may mark the CEO unavailable, and may not enter payment details.
- Q: Drafts, withdraw, and decline? → A: Drafts and edits are supported. After submit, and before any first-approver decision, the author can withdraw, edit, and submit again. After a decline, the author corrects the same submission and sends it again.
- Q: New purposes? → A: A purpose added from the form joins the shared list for everyone immediately. Matching ignores capitalisation and surrounding spaces. Only an operator retires a purpose, by clearing its active flag in the data store. There is no retire screen. Retired purposes remain on old submissions and leave the dropdown.
- Q: Inactive schemes? → A: Every scheme can be chosen, including inactive ones. The author sees an inactive badge and a warning before submit. Reviewers see a permanent flag that the scheme was inactive at submission, including after the scheme is later reactivated.
- Q: What is a nudge? → A: An in-portal note, an email, and an SMS. SMS can be turned off in system settings because it costs money. The default is off. The aging list on the executive dashboard remains either way.
- Q: Who can raise a request, and is it limited by partner? → A: Anyone with the requisition role. CEO and finance can use the module through their own roles for viewing and approving. Creating still requires the requisition role. Customers cannot. CEO and finance see every submission, whichever partner the author’s account sits on. The role is the gate.
- Q: Extra fields? → A: Optional “money needed by” date. Optional supporting files on a requisition. Required proof-of-spend files on a reimbursement. No check of the staff phone on file in this version. Paying that phone from the platform comes later.
- Q: Approval links in email? → A: The mail contains the full submission so a decision can be made while away from a desk. Approve and Decline open this module. If the person is not logged in, they log in first. Nothing is saved until they confirm on the page. A decline still requires the note. A link that was already used, or a submission that was withdrawn, does not change the record.
- Q: How long is too slow? → A: The executive dashboard lists anything still waiting after 48 hours, and shows week-on-week timing for first approval, finance approval, and payout.
- Q: Where do files live, and what is in the path? → A: A private file store named `requisition-documents`, already created on staging and production. No anonymous or signed-in storage policy, and no public link. The folder is the submission id. The file object is the file’s own id. The path does not include the author’s name, the scheme, the short number, or the original filename. The original filename is kept as a label on the file record. Notification mail does not attach the files.
- Q: What if the needed-by date is already past? → A: The date is optional and may be any calendar date, including a past date. It does not block submit or payout.
- Q: Who is emailed when a line reaches finance, and who records the payout? → A: Both the finance user and the finance stand-in are asked to decide the lines. Only the finance user is asked to record the payout.
- Q: What does an Approve or Decline link do when lines are decided one by one? → A: The link opens the submission with that choice pre-selected on each undecided line. The approver can still change individual lines, then confirms once. Nothing is saved before that confirm.
- Q: Which lists exist besides the full list? → A: Waiting on first approval, approved, waiting on finance, declined, and all. Ready to pay is a further list for the finance user only. A submission with both approved and declined lines appears on both the approved list and the declined list.
- Q: Where are actions logged? → A: Every state-changing action, and every notification the module sends, is written to the platform’s existing activity log (the same trail already used for policy and customer status changes: who, when, from, to, reason, correlation id). Opening a list or a submission is not logged. The detail already shown on the submission does not replace this log.

### Session 2026-12-10

- Q: Who should be able to read the activity log of requisition actions? → A: Anyone who can open a submission sees that submission’s full activity. Finance and the CEO also see setup changes (approver names and CEO availability). The root user sees the same activity as finance and the CEO. There is no company-wide log page. Reading the log does not grant approval, payout, or setup-edit rights.
- Q: Can a line amount include cents, or must it be a whole number of shillings? → A: Whole shillings only. An amount with cents is refused.
- Q: If the finance user and the finance stand-in both decide the same line, which decision is kept? → A: The first saved decision stands. The later attempt cannot change it.
- Q: If the confirmation or action email cannot be sent, does the submit, approval, decline, or payout still go through? → A: The action is saved. The failed send is logged. The person can still open the submission in the portal.
- Q: When finance records a cheque payout, which cheque dates must they enter? → A: The date written on the cheque, and the paid date and time.
- Q: Must the CEO and the finance user be two different people? → A: Yes. The same person cannot hold both the CEO role and the finance role.
- Q: Who is allowed to create a requisition or reimbursement? → A: Only people with the requisition role. The CEO and finance must also have that role to create.
- Q: Can the root user open every submission in the module, or only read the activity trail? → A: The root user can open every submission, including its files and activity, and still cannot approve, record a payout, or change the setup unless they also hold those roles.
- Q: Does the finance stand-in see the same company dashboard as the CEO and the finance user? → A: Yes. The finance stand-in sees the company dashboard. Payout entry stays with the finance user only.
- Q: How many files may one submission hold? → A: Up to 10 files.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Submit a requisition or reimbursement (Priority: P1)

A staff member with the requisition role signs in, starts a submission, and chooses whether it is a requisition (money still to be spent) or a reimbursement (money already spent). They add one or more lines. Each line has an amount in whole Kenyan shillings, a purpose, a description they type, and a scheme. They may set an optional date the money is needed by. They can save a draft and return to it. On submit, a reimbursement must include at least one proof-of-spend file. A requisition may include supporting files and does not require them. They receive an email confirmation. The submission goes to the first approver.

**Why this priority**: Nothing else in the module has value until a person can ask for the money and see that the request was received.

**Independent Test**: Sign in as a staff member with the requisition role, save a draft with two lines, submit it, and confirm the author can see it, the first approver is notified, and a reimbursement without a file is refused.

**Acceptance Scenarios**:

1. **Given** a staff member with the requisition role, **When** they save a draft with two lines on different schemes, **Then** the draft is listed only for them and no approver is emailed.
2. **Given** a draft requisition with optional supporting files, **When** they submit, **Then** the submission receives a short number, the author receives a confirmation email, and the first approver receives an action email.
3. **Given** a reimbursement with no files, **When** they try to submit, **Then** submit is refused and the draft is kept.
4. **Given** a line whose scheme is inactive, **When** they pick that scheme, **Then** they see an inactive badge and a warning before submit, and the submission permanently records that the scheme was inactive at that moment.
5. **Given** a purpose they type that matches an existing purpose apart from capitalisation or surrounding spaces, **When** they try to add it, **Then** the existing purpose is used and a second purpose is not created.
6. **Given** a purpose that does not exist, **When** they add it from the form, **Then** it appears in the shared dropdown for every later submission.
7. **Given** a customer, or a portal user without the requisition role and without the CEO or finance role, **When** they open the portal, **Then** they cannot create or view submissions.
8. **Given** a user who holds the CEO role or the finance role but not the requisition role, **When** they try to create a draft, **Then** create is refused. They can still open and decide submissions their role allows.
9. **Given** a draft already has 10 files, **When** the author tries to upload another, **Then** the upload is refused.

---

### User Story 2 - Approve or decline each line (Priority: P1)

The first approver opens a submission, reads every line and any files, and approves or declines each line. A decline requires a note. Approved lines move to finance. Declined lines stay with the author, who can correct those lines on the same submission and send them again. Finance then approves or declines each line that passed the first approval, again with a note when declining. When finance has approved a line, it counts toward the amount that can be paid.

**Why this priority**: The business rule is that money is not paid until both approvals exist, and a bad line must not hold back the lines that were accepted.

**Independent Test**: Submit three lines, approve two and decline one at the first stage, then have finance approve the two that arrived. Confirm the declined line is back with the author and the approved amount is the sum of the two.

**Acceptance Scenarios**:

1. **Given** a submission with taxi 1,000, t-shirts 5,000, and airtime 500, **When** the first approver approves the first two and declines airtime with a note, **Then** finance sees taxi and t-shirts only, the author sees airtime declined with the note, and finance is not asked for a note.
2. **Given** those two lines are with finance, **When** finance approves both, **Then** the payable amount is 6,000 and airtime remains declined with the author.
3. **Given** finance declines one of those lines, **When** they save the decision, **Then** a note is required, the author is emailed, and that line does not count toward the payable amount.
4. **Given** the author is the first approver or the finance approver for this submission, **When** they try to decide their own line, **Then** the decision is refused.
5. **Given** a line the author edits after it was approved, **When** they save, **Then** that line’s approvals are cleared and it returns to the first approver. Lines they do not edit stay as decided.
6. **Given** every line has been approved by finance, **When** an approver looks at the submission, **Then** it is marked approved for payment.
7. **Given** both the finance user and the finance stand-in have a line open for decision, **When** the stand-in saves an approval first, **Then** that line is approved and the finance user’s later attempt cannot change it.

---

### User Story 3 - Record the payout (Priority: P1)

After the lines that will be paid have been approved by finance, the finance user records one payout for the submission. They choose M-Pesa or cheque. For M-Pesa they enter the transaction reference, the date and time paid, the person or supplier paid, and the phone number that was paid. For a cheque they enter the payee, the cheque number, the date written on the cheque, and the date and time paid. The finance stand-in cannot enter this. Recording the payout closes the submission: declined lines that were not sent again stay declined.

**Why this priority**: Finance needs a queue that shrinks, and the company needs a record of how and when the money left, before in-platform disbursement exists.

**Independent Test**: Take a fully finance-approved submission, sign in as the finance user, record an M-Pesa payout, and confirm the stand-in cannot open the payment form and the submission leaves the ready-to-pay list.

**Acceptance Scenarios**:

1. **Given** at least one line is finance-approved and no line is still awaiting a decision, **When** the finance user records an M-Pesa payout, **Then** one payment is stored for the sum of the finance-approved lines, with reference, paid date and time, payee, and phone number.
2. **Given** the same ready-to-pay submission, **When** the finance user records a cheque, **Then** the payment stores payee, cheque number, the date written on the cheque, and the paid date and time.
3. **Given** the finance stand-in is signed in, **When** they open a ready-to-pay submission, **Then** they do not get the payment form.
4. **Given** a line is still awaiting the first approver or finance, or the author has sent a declined line back and it is not yet decided, **When** finance tries to record the payout, **Then** the payout is refused.
5. **Given** the payout has been recorded, **When** the author tries to correct a line that was left declined, **Then** the submission stays closed.
6. **Given** a submission is ready to pay, **When** a staff member who is not finance opens the portal, **Then** they do not see the ready-to-pay queue.

---

### User Story 4 - See only what your role allows (Priority: P1)

A staff member sees only the submissions they created, 15 at a time, with further pages after that. The CEO, finance, and the finance stand-in see every submission, with the same page size, and can narrow the list by the date it was submitted, the person, the scheme, and the purpose. The lists are waiting on first approval, approved, waiting on finance, declined, and all submissions. A submission that has both an approved line and a declined line appears on the approved list and the declined list. Ready to pay is visible to the finance user only. The CEO and the finance stand-in do not see payment entry. A named line manager sees only the submissions that named them. The person named to approve the CEO’s own requests, and the person named to give the second approval on finance’s own requests, can open those submissions.

**Why this priority**: Field staff must not browse other people’s requests, and finance must be able to find a request that is stuck.

**Independent Test**: Create submissions as two staff members. Confirm each sees only their own. Sign in as finance and filter by one person, one scheme, and a date range, and confirm ready to pay is absent for a plain staff member.

**Acceptance Scenarios**:

1. **Given** a staff member has 16 submissions, **When** they open their list, **Then** they see 15 and a way to the next page, and none of another person’s submissions.
2. **Given** finance is signed in, **When** they filter by submitter, scheme, purpose, and a from-to submitted date, **Then** the list shows only matches, including items the CEO has not yet decided.
3. **Given** the CEO is signed in, **When** they open the company list, **Then** they see every submission and do not see the payment-entry action.
4. **Given** a submission used an inactive scheme, **When** a reviewer sees the list or the detail, **Then** the inactive-at-submission flag is visible even if the scheme is active again.
5. **Given** one line was approved and another was declined, **When** finance opens the approved list and the declined list, **Then** that submission appears on both.
6. **Given** the finance stand-in is signed in, **When** they filter the company list, **Then** they can use the same filters as finance and they do not see payment entry.
7. **Given** a staff member opens their own submission, **When** they view its activity, **Then** they see every logged action on that submission and they do not see approver-name or CEO-availability changes.
8. **Given** the root user is signed in and holds none of the requisition, CEO, or finance roles, **When** they open a submission, **Then** they see its lines, files, and activity, and they cannot approve, record a payout, or change the setup. They can also read setup-change activity.

---

### User Story 5 - Cover the CEO and finance when they are the requester or away (Priority: P2)

The finance user maintains a setup screen with three names: the finance stand-in, the person who gives first approval on the CEO’s own submissions, and the person who gives the second approval on finance’s own submissions. The CEO’s approver cannot be finance. Finance’s second approver cannot be finance. The finance stand-in can turn the CEO-unavailable switch on or off, including a date range, and cannot change those three names. No other role can open the screen. When the CEO is unavailable, each new staff submission, and finance’s own submission, must name another user who has the requisition role. That person cannot be the author, cannot be the finance user, and cannot be the person who would give the second approval on that same submission. The CEO’s own submission does not use that picker. It always goes first to the person named for the CEO’s requests, including while the CEO is marked unavailable. The CEO still receives staff submissions raised while they are unavailable and may still approve them. The named person sees only the submissions that named them. Submissions already in the CEO’s queue stay with the CEO only. The CEO is emailed about what was submitted and what the named person decided during the unavailable window. The first person to decide a line wins. The other finds that line already decided.

**Why this priority**: The two-step chain has to keep working when the CEO is away and when the CEO or finance is the person asking for money. It is not required for the first ordinary staff request.

**Independent Test**: Mark the CEO unavailable, submit as a sales officer naming their manager, and confirm both the manager and the CEO can approve, an older waiting item stays CEO-only, and the manager cannot see the rest of the queue. Separately, submit as the CEO and as finance and confirm the nominated people are the ones asked to act, and that neither nomination can be finance.

**Acceptance Scenarios**:

1. **Given** the CEO is marked unavailable from today through a later date, **When** a staff member submits without naming an approver, **Then** submit is refused.
2. **Given** they name their line manager, **When** the submission is sent, **Then** the manager and the CEO are both asked to act, either may approve or decline the lines, and the manager’s list contains only submissions that named them.
3. **Given** a submission was already waiting on the CEO before the switch, **When** the CEO is marked unavailable, **Then** that submission stays with the CEO and does not appear for a newly named manager.
4. **Given** the CEO submits their own request while marked unavailable, **When** it is sent, **Then** the person named for the CEO’s requests is still the first approver, that person is not finance, the per-request picker is not shown, and finance is the second approver.
5. **Given** finance submits their own request while the CEO is available, **When** it is sent, **Then** the CEO is the first approver and the person named for finance’s requests is the second approver, and that person is not finance.
6. **Given** finance submits their own request while the CEO is unavailable, **When** they name a line manager who is not themselves and not their second approver, **Then** that manager is the first approver and the person named for finance’s requests is the second approver.
7. **Given** the unavailable window has ended, **When** a staff member starts a new submission, **Then** the approver picker is hidden and the first approver is the CEO again.
8. **Given** someone tries to name themselves, or to name the finance user, or to name the person who would give the second approval on that submission, **When** they save, **Then** the choice is refused.
9. **Given** both the CEO and the named manager have the submission open, **When** the manager declines a line with a note, **Then** that line is declined and the CEO can no longer decide it.
10. **Given** a staff member is signed in, **When** they open the setup screen, **Then** it is refused. **Given** the finance user is signed in, **When** they save the three names and a date range, **Then** those settings are what the next submission uses. The finance stand-in can change only the unavailable switch and the date range.
11. **Given** an operator tries to give both the CEO role and the finance role to the same person, or tries to name the CEO as the finance stand-in, **When** they save, **Then** the assignment is refused.

---

### User Story 6 - Decide from email without a one-click surprise (Priority: P2)

On submit, the author is emailed a confirmation. Whenever someone must act, that person is emailed. When lines reach finance, both the finance user and the finance stand-in are emailed. When the submission becomes ready to pay, only the finance user is emailed. The author receives one email for each confirm, listing the lines decided in that confirm. A decline email includes the note. The mail shows the type, the short number, every line (amount, purpose, description, scheme, inactive flag), the needed-by date, and who submitted it. It does not attach the files. Approve and Decline links open the submission in this module with that choice pre-selected on each line that is still undecided. The approver can change the choice on individual lines, then confirms once. If the reader is already signed in, the page shows the submission and waits for that confirm. Decline still requires a note for each line being declined. If they are not signed in, they sign in and land on the same page. A link for a submission that was withdrawn, already decided, or closed tells them it can no longer be actioned and does not change the record.

**Why this priority**: Approvers are often away from a desk. The mail has to be enough to decide, and opening the mail must not itself approve or decline money.

**Independent Test**: Submit a two-line request, open the approver mail, follow Approve while signed in, confirm on the page, and see the lines approved. Follow Decline, leave the note empty, and confirm the decision is not saved. Open a link after the author has withdrawn and confirm the submission is unchanged.

**Acceptance Scenarios**:

1. **Given** a submission has just been sent, **When** the author and the first approver check their email, **Then** the author has a confirmation and the approver has the full line details plus Approve and Decline links, and neither mail has the files attached.
2. **Given** the approver follows Approve from the mail while signed in, **When** the page loads, **Then** each undecided line is pre-selected as approved, the approver can switch a line to decline, and nothing is saved until they press confirm.
3. **Given** the approver follows Decline, **When** they confirm without a note on a line they are declining, **Then** the decline is refused and the lines stay where they were.
4. **Given** the approver is signed out, **When** they follow the link, **Then** they sign in and return to that submission’s confirm page.
5. **Given** the author withdrew the submission, **When** the approver follows the old link, **Then** they see that it can no longer be actioned and the draft is unchanged.
6. **Given** the CEO is marked unavailable, **When** a named manager approves or declines, **Then** the CEO receives an email of that submission and that decision.
7. **Given** mail cannot be delivered, **When** the author submits, **Then** the submission is still saved with its short number, the failed send appears in the activity log, and the first approver can still open it in the portal.

---

### User Story 7 - Dashboards and how long approval takes (Priority: P2)

Staff see a personal dashboard of their own submissions. The CEO, finance, and the finance stand-in share one company dashboard. The root user sees that same company dashboard read-only (open submissions, files, and activity; no approve, payout, or setup-edit from root alone). Both staff and company views show the queues that matter to that person, in shillings as well as counts. The company dashboard also shows how long the chain is taking: time from submit to first approval complete, from that point to finance approval complete, and from finance approval to payout. It compares those durations week on week (UTC Monday–Sunday), draws the trend, and lists anything still waiting after 48 hours. Each submission shows the four times: submitted, first approval finished, finance approval finished, and paid.

**Why this priority**: The company asked for the dashboards so slow approvals can be seen and discussed. The queues in Stories 2 and 4 already let people do the work.

**Independent Test**: With submissions in each state, open the staff dashboard as the author and see only their figures. Open the company dashboard as finance, see company totals, a row older than 48 hours, and the week-on-week durations. Open the company dashboard as root (without ceo/finance roles) and see the same company figures without payout entry or setup controls.

**Acceptance Scenarios**:

1. **Given** a staff member is signed in, **When** they open their dashboard, **Then** they see this month’s counts and shilling totals for waiting on first approval, waiting on finance, ready to pay, and declined, only for their own submissions, plus their latest submissions with purpose, scheme, amount, status, inactive flag, and decline note where there is one, and a way to start a new submission.
2. **Given** the CEO, finance, or the finance stand-in opens the company dashboard, **When** the page loads, **Then** they see the same four queues for the whole company, the age of the oldest item still waiting on first approval, submissions that used an inactive scheme, this month against last month for amount requested, amount approved by both, and amount declined, approved amounts by purpose and by scheme, and the people with the highest approved totals this month. The stand-in still does not see payout entry.
3. **Given** the root user opens the company dashboard without holding ceo or finance roles, **When** the page loads, **Then** they see the same company queues and timing as finance/CEO, and they cannot record a payout or change the setup from that access alone.
4. **Given** a line has been waiting more than 48 hours for its current decision (first approval, finance approval, or payout), **When** finance, the CEO, or root opens the dashboard, **Then** that submission appears on the slow list, including when an earlier stage was fast.
5. **Given** several submissions were paid across two weeks, **When** they open the timing view, **Then** they see the median hours for each of the three stages, this week against the previous week (UTC Monday–Sunday weeks), and a trend of those durations.
6. **Given** a single submission is open, **When** an allowed viewer reads it, **Then** they see when it was submitted, when first approval finished, when finance approval finished, and when it was paid, the hours between those points, and on each line who made each decision and when.
7. **Given** a staff member opens their dashboard, **When** they look for company timing or another person’s totals, **Then** those figures are not shown. They do see how long their own items have been waiting.

---

### User Story 8 - Nudge a stuck first approval (Priority: P3)

Finance can nudge the person who currently owes the first decision on a submission that is still waiting. The nudge leaves a note on the submission, sends that person an email, and sends an SMS only when the SMS option is turned on. The option lives in system settings and is off unless someone turns it on. The dashboard slow list is available whether or not SMS is on.

**Why this priority**: Chasing the CEO is how finance unblocks staff, and it can wait until submit, approve, and pay are in place.

**Independent Test**: Leave a submission waiting on the CEO, nudge it with SMS turned off, and confirm the in-portal note and the email exist and no SMS is sent. Turn SMS on and confirm a second nudge also sends an SMS.

**Acceptance Scenarios**:

1. **Given** SMS nudges are off and a submission is waiting on the CEO, **When** finance nudges it, **Then** the CEO sees a note on the submission and receives an email, and no SMS is sent.
2. **Given** SMS nudges are on, **When** finance nudges the named line manager on a submission from the unavailable window, **Then** the manager receives the note, the email, and an SMS.
3. **Given** a staff member who is not finance, **When** they try to nudge, **Then** the action is refused.
4. **Given** a submission is no longer waiting on first approval, **When** finance tries to nudge it, **Then** the nudge is refused.

---

### Edge Cases

- A submission with one line behaves the same as a multi-line submission. Approving that line completes the stage.
- The author withdraws only before any line has a first-approver decision. Withdraw returns it to draft, stops further action from existing email links, and does not email a decision.
- After any line has been decided, the author cannot withdraw the submission. They can edit declined lines and resubmit those lines. A line sent again returns to the first approver on that submission (the CEO, or the manager named on it), even if the unavailable window has since ended. Approved lines stay locked unless the author changes them, which clears that line’s decisions and sends that line back to the same first approver.
- Once a payout is recorded, the submission is closed. No further edit, resubmit, approval, or second payout is possible.
- Payout is refused while any line is awaiting a decision, including a line the author has sent back after a decline.
- The payable amount is the sum of lines finance has approved. Declined lines are excluded.
- The first approver and finance cannot approve or decline their own submission. The setup screen refuses a nomination that would make finance the first approver of the CEO’s request, or finance the second approver of finance’s own request.
- Naming a line manager who does not have the requisition role, naming yourself, naming the finance user, or naming the person who would give the second approval on that same submission is refused.
- When both the CEO and a named manager can decide a line, the first saved decision stands. The other person sees the line as already decided.
- When both the finance user and the finance stand-in can decide a line, the first saved decision stands. The later attempt cannot change it.
- Outside the unavailable window, the line-manager picker is not shown. During the window it is required. An open-ended switch and a from-to date range both count as unavailable. When the end date has passed, the CEO is treated as available again without a separate action.
- Exactly one user holds the CEO role and exactly one user holds the finance role. Those two people MUST be different. The finance stand-in does not hold the finance role, and MUST NOT be the same person as the CEO.
- A new purpose is stored with the spelling of the person who first added it, after surrounding spaces are removed. A later attempt that differs only by capitalisation or surrounding spaces selects that purpose.
- A retired purpose remains visible on submissions that already use it and is absent from the dropdown.
- Scheme inactive status is copied onto the line at submit and is not rewritten if the scheme is later activated or deactivated.
- Files can be added or removed while the submission is a draft or withdrawn, before any line is approved. After any line is approved, files already stored stay. The author may add files when correcting a declined line and may not remove files already stored.
- A file larger than 10 MB, or a file that is not a PDF, JPEG, PNG, or WebP, is refused. A submission may hold at most 10 files. A further upload is refused.
- Notification email describes the files and does not include them. Files open only from the submission page, and only for someone who is allowed to see that submission.
- Following an email link never saves an approval or a decline by itself. Mailbox security scanners that open links do not change the submission.
- A draft has no short-number emails. The short number is assigned at first submit and kept for the life of the record, including after withdraw and resubmit.
- Amounts are whole Kenyan shillings. A line amount must be a positive whole number. An amount with cents, or zero, is refused.
- Needed-by date, when set, is a date only and may be today, in the future, or in the past. It is not a due date the system enforces against submit or payout.
- The CEO and finance roles are not offered on the account-registration role list. The requisition role is offered there. Customers never receive it. The CEO and finance create submissions only when they also have the requisition role.
- Partner on the author’s account does not filter what the CEO or finance can see.
- Empty purpose, empty description, or missing scheme on a line blocks submit. A submission with no lines cannot be submitted.
- If the activity log cannot be written, the action is refused and the submission is left as it was.
- If a confirmation or action email, or an SMS nudge, cannot be sent, the submit, approval, decline, payout, or nudge is still saved. The failed send is written to the activity log. The person can still open the submission in the portal.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST let a user with the requisition role create, edit, and delete their own drafts, and MUST hide drafts from everyone else. Holding the CEO role or the finance role without the requisition role MUST NOT allow create. The CEO and finance MAY still open and decide submissions their roles allow.
- **FR-002**: A submission MUST be either a requisition or a reimbursement for its whole life. The author chooses that on the draft.
- **FR-003**: A submission MUST contain one or more lines and MUST contain at most 20 lines. A further line MUST be refused. Each line MUST have its own amount in whole Kenyan shillings, purpose, free-text description, and scheme. An amount with cents MUST be refused.
- **FR-004**: The scheme picker MUST list every scheme. An inactive scheme MUST show an inactive badge. Submit MUST warn the author when any chosen scheme is inactive, and MUST store on that line that the scheme was inactive at submit, together with the scheme name at that moment. Later changes to the scheme MUST NOT change that record.
- **FR-005**: The author MAY set an optional needed-by date on the submission. When set, it MUST be a calendar date, and a past date MUST be accepted. It MUST NOT block submit or payout.
- **FR-006**: A requisition MAY have supporting files. A reimbursement MUST have at least one file before submit. A submission MUST hold at most 10 files. A further upload MUST be refused.
- **FR-007**: Files MUST be kept in the private store `requisition-documents`. The storage path MUST be the submission id and the file id only. The original filename MUST be stored as a label and MUST NOT be part of the path. The path MUST NOT include the author’s name or the scheme. Files MUST be accepted only as PDF, JPEG, PNG, or WebP, and only up to 10 MB each. Files MUST NOT be deleted automatically.
- **FR-008**: A file MUST be downloadable only by someone who is allowed to open that submission, and only through the module after they are signed in. Public links and direct browser access to the store MUST NOT succeed.
- **FR-009**: Purposes MUST be a shared list. Adding a purpose from the form MUST make it available to everyone. The system MUST treat two purposes as the same when they match after surrounding spaces are removed and capitalisation is ignored, and MUST keep the first spelling. An operator MUST be able to retire a purpose by clearing its active flag in the data store, with no screen for that action. A retired purpose MUST stay on existing lines and MUST leave the dropdown.
- **FR-010**: Submit MUST assign a stable short number of the form `RQ-YYYY-####`, email the author a confirmation, and email the people who must act next, following FR-022. Drafts MUST NOT send those emails. The short number MUST NOT appear in the file storage path.
- **FR-011**: Before any line has a first-approver decision, the author MUST be able to withdraw the submission back to a draft, edit it, and submit it again under the same short number. Existing action links MUST then report that the submission can no longer be actioned.
- **FR-012**: The first approver and finance MUST decide each line separately. An approved line MUST move to the next stage. A declined line MUST stay with the author and MUST include a note from the person who declined it. The other approver MUST NOT be required to add a note for a line they did not decline.
- **FR-013**: The author MUST be able to correct declined lines on the same submission and send those lines again. A line sent again MUST return to the first approver already on that submission. Changing a line that was already approved MUST clear that line’s decisions and return it to that same first approver. Lines the author does not change MUST keep their decisions.
- **FR-014**: A person MUST NOT approve or decline a line on their own submission.
- **FR-015**: While the CEO is available, the first approver for a staff submission MUST be the single user who holds the CEO role. Finance’s own submission MUST use that same first approver, and then the person named in advance as finance’s second approver. The CEO’s own submission MUST use the person named in advance as the CEO’s first approver, including while the CEO is marked unavailable, and then the finance user. The per-request approver picker MUST NOT be shown for the CEO’s own submission. Those two named people MUST NOT be the finance user.
- **FR-016**: The finance user MUST be able to name the finance stand-in, the first approver for the CEO’s own submissions, and the second approver for finance’s own submissions, and to mark the CEO unavailable with an immediate switch or a date range. The finance stand-in MUST be able to change only that switch and date range. No other role MUST be able to change this setup. During the unavailable window, a new staff submission, and finance’s own submission, MUST name an approver who has the requisition role, is not the author, is not the finance user, and is not the person who would give the second approval on that submission. The CEO MUST still be able to decide lines on staff submissions raised in that window. Concurrent decisions on the same line MUST follow FR-027. The named approver MUST see only submissions that named them. Submissions already waiting on the CEO MUST stay with the CEO only. The CEO MUST be emailed about submissions and decisions made in that window.
- **FR-017**: The finance stand-in MUST be named in advance, MUST be able to give the finance-stage decision, MUST be able to mark the CEO unavailable, and MUST NOT be able to record a payout or change the named approvers. The stand-in MUST NOT hold the finance role and MUST NOT be the CEO. Concurrent decisions on the same line MUST follow FR-027.
- **FR-018**: The finance user MUST record exactly one payout per submission, for the sum of lines finance approved, as either M-Pesa or cheque. M-Pesa MUST capture transaction reference, paid date and time, payee (a staff member or a supplier name), and the phone number paid. Cheque MUST capture payee, cheque number, the date written on the cheque, and the paid date and time. Payout MUST be refused while any line is still awaiting a decision. After payout the submission MUST be closed.
- **FR-019**: A staff member MUST see only their own submissions. The CEO, finance, and the finance stand-in MUST see every submission, with no partner filter. The root user MUST be able to open every submission, including its files and activity, with no partner filter, and MUST NOT gain approve, payout, or setup-edit rights from that access alone. The named approver on a submission MUST be able to open that submission, and the people named for the CEO’s own requests and for finance’s own requests MUST be able to open those submissions. Lists MUST include waiting on first approval, approved, waiting on finance, declined, and all. A submission with both an approved line and a declined line MUST appear on the approved list and the declined list. Ready to pay and payout entry MUST be visible only to the finance user. Lists MUST show 15 submissions per page and then paginate. The CEO, finance, and the finance stand-in MUST be able to filter by submitted date range, person, scheme, and purpose.
- **FR-020**: The account-registration role list MUST offer the requisition role and MUST NOT offer the CEO role or the finance role. Customers MUST NOT be able to open the module. The CEO role and the finance role MUST be assignable only outside that screen. Exactly one user MUST hold the CEO role and exactly one user MUST hold the finance role, and they MUST be different people. Assigning both roles to the same person MUST be refused.
- **FR-021**: Action emails MUST include the submission type, short number, author, needed-by date, and every line’s amount, purpose, description, scheme, and inactive flag. They MUST NOT attach files. Approve and Decline links MUST open a signed-in confirm page with that choice pre-selected on each undecided line. The approver MUST be able to change the choice per line before confirming. The decision MUST be saved only after the person confirms. Each declined line MUST have its own note. A link for a withdrawn, already decided, or closed submission MUST NOT change it.
- **FR-022**: The author MUST be emailed on submit, and MUST receive one email for each confirm that decides their lines. A decline email MUST include the note for each declined line. The person who must act next MUST be emailed. When lines reach finance, both the finance user and the finance stand-in MUST be emailed. When the submission becomes ready to pay, only the finance user MUST be emailed. A failure to send an email or SMS MUST NOT roll back the submit, approval, decline, payout, or nudge. The failed send MUST be written to the activity log, and the person MUST still be able to open the submission in the portal.
- **FR-023**: Staff MUST have a personal dashboard of their own counts, shilling totals, latest submissions, decline notes, and time waiting, plus a way to start a submission. The CEO, finance, and the finance stand-in MUST share a company dashboard with company queue totals, inactive-scheme submissions, month-against-month amounts, breakdown by purpose and scheme, highest approved totals by person, the oldest item waiting on first approval, items whose current stage has been waiting longer than 48 hours, and week-on-week median hours (UTC Monday–Sunday weeks) for submit-to-first-approval, first-approval-to-finance-approval, and finance-approval-to-payout, with a trend. The root user MUST see that same company dashboard read-only and MUST NOT gain approve, payout, or setup-edit rights from that access alone. Each submission MUST show those four timestamps and the hours between them, and each line MUST show who made each decision and when. Payout entry MUST remain with the finance user only.
- **FR-024**: Finance MUST be able to nudge the person who currently owes the first decision. A nudge MUST write a note on the submission and send an email. It MUST send an SMS only when the system setting for SMS nudges is on. That setting MUST default to off. A nudge MUST be refused when no first decision is owed.
- **FR-025**: The module MUST keep, and show on the submission, who decided each line, when, and the decline note, and who recorded the payout and when.
- **FR-026**: Every state-changing action in this module, and every notification it sends, MUST be written to a durable activity trail that operators can query alongside policy and customer status-change history. The trail MUST use a **sibling table** (e.g. `requisition_activity_events`) with the same service façade pattern as `EntityStatusChange` (actor, time, from, to, reason, correlation id)—not a second ad-hoc console log, and not a reshape of the policy/customer `EntityStatusChange` rows. Each entry MUST include who acted, when, what changed (from and to), the reason when there is one, and the correlation id. The actions are: creating, editing, and deleting a draft; adding or removing a file; adding a purpose; submitting; withdrawing; approving or declining a line; sending a line again; nudging; changing the approval setup or the CEO-unavailable window; recording the payout; and sending or failing to send an email or SMS from this module. Opening a list or a submission MUST NOT be logged. A failure to write the activity entry MUST stop the action, so the module never completes a change that has no log entry. Anyone who can open a submission MUST be able to read that submission’s full activity on the submission. Finance, the CEO, and the root user MUST also be able to read setup-change activity (approver names and CEO availability). No other user MUST see setup-change activity. There MUST NOT be a separate company-wide log page. Permission to read the log, or to open a submission as the root user, MUST NOT by itself allow approving, recording a payout, or changing the setup.
- **FR-027**: When more than one person is allowed to decide the same line at the same stage, the first saved decision MUST stand. A later attempt MUST NOT change that decision, and the later actor MUST see the line as already decided.

### Key Entities

- **Submission**: One requisition or reimbursement. Holds the author, type, status, short number, optional needed-by date, and the four timing points (submitted, first approval complete, finance approval complete, paid).
- **Line**: One whole-shilling amount, purpose, description, and scheme on a submission. Holds the inactive-at-submission flag and scheme name captured at submit, the first decision, the finance decision, the time and person for each decision, and the decline note.
- **Purpose**: A shared label staff can add. Has an active flag an operator can clear in the data store. Unique when compared without regard to capitalisation or surrounding spaces.
- **File**: A document on a submission. Holds the original filename as a label, the type, the size, and the private storage location. A submission may have up to 10 files.
- **Payout**: The single payment record on a submission. Either M-Pesa (reference, paid at, payee, phone) or cheque (payee, cheque number, date written on the cheque, paid at), entered by the finance user.
- **Approval setup**: The finance stand-in, the first approver for the CEO’s own submissions, the second approver for finance’s own submissions, and the CEO-unavailable switch or date range.
- **Nudge**: A note, email, and optional SMS from finance to the person who owes the first decision on a submission.
- **Activity entry**: One row in the requisition sibling activity table for a requisition action (same façade fields as policy/customer status changes: actor, time, from, to, reason, correlation id). Tied to the submission, and to the line when the action is about one line. Setup changes are not tied to a submission. A person who can open the submission can read its entries. Finance, the CEO, and the root user can also read setup-change entries.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A staff member can save a two-line draft and submit it, including a file on a reimbursement, in under 5 minutes.
- **SC-002**: An approver who is already signed in can open an email link, read the lines, and confirm a decision in under 2 minutes.
- **SC-003**: In a trial of 20 submissions, every staff member sees only their own, and finance can find a submission by person, scheme, purpose, and date on the first filter attempt.
- **SC-004**: Declining one line of a three-line submission never blocks the other lines from reaching finance, and the payable amount equals the sum of the lines finance approved.
- **SC-005**: Opening an Approve or Decline email link, without pressing confirm, leaves the submission unchanged in 100% of trials, including when the link is fetched by a mailbox scanner.
- **SC-006**: A line that has waited more than 48 hours in its current stage appears on the company dashboard slow list, including when an earlier stage finished quickly, and the week-on-week medians for the three stages match the timestamps on the underlying submissions.
- **SC-007**: After payout, the submission no longer appears on the ready-to-pay list, and the stored payee, reference or cheque number, and paid time match what finance entered.
- **SC-008**: A file cannot be opened by a person who cannot open the submission, and cannot be opened from a public link.
- **SC-009**: After a trial that submits, decides, nudges, and records a payout, every one of those actions appears on that submission for anyone allowed to open it, a staff member does not see setup changes, and the root user can open the submission, see its files and activity, and see setup changes, without being able to approve or pay. A list view that was only opened does not appear.

## Assumptions

- The staff portal is the existing agent-registration portal. People who can raise a submission are portal users created as brand ambassadors. A customer login is out of this module.
- The requisition role is added beside the roles already offered when an account is created. CEO and finance are additional roles stored the same way, hidden on that screen, and assigned by an operator in the account store. There is one CEO and one finance user, and they are two different people. Creating a submission requires the requisition role even for those users.
- “Company-wide” means CEO and finance see every submission regardless of the partner stored on the author’s account. External agents appear only if someone gives them the requisition role.
- Amounts are whole Kenyan shillings, with no cents. The needed-by date is informational and does not block payout.
- The private bucket `requisition-documents` already exists on staging and production. It stays private. It has no storage policy for anonymous or signed-in browser access. File size limit is 10 MB. At most 10 files per submission. Allowed types are PDF, JPEG, PNG, and WebP. Local development may keep the same paths on disk.
- Notification email uses the address already stored for the portal account, and the mail the platform already sends. SMS, when the nudge setting is on, uses the messaging the platform already sends. The SMS nudge setting defaults to off.
- One payout is recorded by hand. Sending money from the company Paybill to a Paybill, a biller, or a staff phone is out of scope. The phone captured on an M-Pesa payout is the number that was paid, which may be a supplier, and is not checked against the staff profile.
- A submission can be paid only when every line is either finance-approved or still declined and not sent back. That is what keeps “approved lines move forward” and “one payment for the submission” true at the same time. After payout, leftover declined lines stay declined.
- Files sit on the submission, not on each line. The approver sees them on the submission while deciding the lines.
- The first spelling of a purpose is the one that is shown. Retirement is an active flag the operator clears in the data store.
- The 48-hour slow list uses elapsed time in the current stage, not business hours. The stages are waiting for first approval (from submit), waiting for finance (from first approval), and waiting for payout (from finance approval).
- A week is Monday through Sunday in **UTC**. Month figures use the calendar month in UTC. Week-on-week timing uses the median of completed intervals in each UTC week. A stage that is not finished yet is excluded from that stage’s median and can still appear on the slow list.
- Dashboard content is the set agreed for build: personal figures for staff, and the company queues, breakdowns, inactive-scheme callout, 48-hour list, and week-on-week timing for the CEO, finance, the finance stand-in, and the root user (read-only company view).
- Requisition activity uses a **sibling** durable table (accepted Research D3), queried through a shared activity service façade with the same fields as `EntityStatusChange` (actor, time, from, to, reason, correlation id). Policy and customer status changes keep using `EntityStatusChange`. Server console output is not the audit record.
- The root user is the existing bootstrap account. For this module, that account can open every submission (including files), read its activity, and read setup-change activity. It does not gain approver, payout, or setup-edit rights unless it also holds the role that grants them.
- Empty states, loading and error presentation, accessibility/keyboard behaviour, mobile/responsive layout, inactive-scheme dashboard callout styling, and in-app success/error toasts follow existing agent-registration portal patterns. This module does not invent separate UX rules for those.

## Out of Scope

- Paying the money from this platform through M-Pesa, including Paybill, biller, and staff-phone payout.
- Checking the payout phone against the phone on the staff profile.
- A screen to retire purposes, or a screen to grant the CEO or finance role.
- Attaching proof files to notification email.
- A second payout on the same submission.
- Partner-scoped queues or a partner filter.
