-- CreateEnum for Submission Types
CREATE TYPE "SubmissionType" AS ENUM ('REQUISITION', 'REIMBURSEMENT');

-- CreateEnum for Submission Status
CREATE TYPE "SubmissionStatus" AS ENUM ('DRAFT', 'PENDING_FIRST_APPROVAL', 'PENDING_FINANCE', 'READY_TO_PAY', 'PAID', 'WITHDRAWN');

-- CreateEnum for Line Decisions
CREATE TYPE "LineDecision" AS ENUM ('PENDING', 'APPROVED', 'DECLINED');

-- CreateEnum for Payout Methods
CREATE TYPE "PayoutMethod" AS ENUM ('MPESA', 'CHEQUE');

-- CreateTable: requisition_purposes
CREATE TABLE "requisition_purposes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "nameNormalized" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "requisition_purposes_pkey" PRIMARY KEY ("id")
);

-- CreateTable: requisition_submissions
CREATE TABLE "requisition_submissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "shortNumber" TEXT,
    "type" "SubmissionType" NOT NULL,
    "status" "SubmissionStatus" NOT NULL DEFAULT 'DRAFT',
    "authorUserId" UUID NOT NULL,
    "neededByDate" DATE,
    "namedFirstApproverUserId" UUID,
    "schemeInactiveAny" BOOLEAN DEFAULT false,
    "submittedAt" TIMESTAMP(3),
    "firstApprovalCompletedAt" TIMESTAMP(3),
    "financeApprovalCompletedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requisition_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable: requisition_lines
CREATE TABLE "requisition_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "submissionId" UUID NOT NULL,
    "amountKes" INTEGER NOT NULL,
    "purposeId" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "schemeId" INTEGER NOT NULL,
    "schemeNameAtSubmit" TEXT,
    "schemeInactiveAtSubmit" BOOLEAN,
    "firstDecision" "LineDecision" NOT NULL DEFAULT 'PENDING',
    "firstDecisionBy" UUID,
    "firstDecisionAt" TIMESTAMP(3),
    "firstDeclineNote" TEXT,
    "financeDecision" "LineDecision" NOT NULL DEFAULT 'PENDING',
    "financeDecisionBy" UUID,
    "financeDecisionAt" TIMESTAMP(3),
    "financeDeclineNote" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "requisition_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable: requisition_files
CREATE TABLE "requisition_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "submissionId" UUID NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "mimeType" VARCHAR(100) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageBucket" TEXT NOT NULL DEFAULT 'requisition-documents',
    "storagePath" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "requisition_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable: requisition_payouts
CREATE TABLE "requisition_payouts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "submissionId" UUID NOT NULL,
    "method" "PayoutMethod" NOT NULL,
    "amountKes" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "payeeName" TEXT NOT NULL,
    "mpesaReference" TEXT,
    "mpesaPhone" TEXT,
    "chequeNumber" TEXT,
    "chequeDate" DATE,
    "recordedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "requisition_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable: requisition_approval_setup
CREATE TABLE "requisition_approval_setup" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "financeStandInUserId" UUID,
    "ceoOwnFirstApproverUserId" UUID,
    "financeOwnSecondApproverUserId" UUID,
    "ceoUnavailable" BOOLEAN NOT NULL DEFAULT false,
    "ceoUnavailableFrom" TIMESTAMP(3),
    "ceoUnavailableTo" TIMESTAMP(3),
    "smsNudgeEnabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "requisition_approval_setup_pkey" PRIMARY KEY ("id")
);

-- CreateTable: requisition_nudges
CREATE TABLE "requisition_nudges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "submissionId" UUID NOT NULL,
    "createdBy" UUID NOT NULL,
    "targetUserId" UUID NOT NULL,
    "note" TEXT NOT NULL,
    "emailSent" BOOLEAN NOT NULL DEFAULT false,
    "emailSentAt" TIMESTAMP(3),
    "emailFailure" TEXT,
    "smsSent" BOOLEAN NOT NULL DEFAULT false,
    "smsSentAt" TIMESTAMP(3),
    "smsFailure" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "requisition_nudges_pkey" PRIMARY KEY ("id")
);

-- CreateTable: requisition_activity_events
CREATE TABLE "requisition_activity_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "entityType" TEXT NOT NULL,
    "submissionId" UUID,
    "lineId" UUID,
    "actorUserId" UUID NOT NULL,
    "fromState" TEXT,
    "toState" TEXT,
    "reason" TEXT,
    "correlationId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "requisition_activity_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable: requisition_number_counters
CREATE TABLE "requisition_number_counters" (
    "year" INTEGER NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requisition_number_counters_pkey" PRIMARY KEY ("year")
);

-- CreateIndex
CREATE UNIQUE INDEX "requisition_purposes_nameNormalized_key" ON "requisition_purposes"("nameNormalized");
CREATE INDEX "requisition_purposes_isActive_idx" ON "requisition_purposes"("isActive");

CREATE UNIQUE INDEX "requisition_submissions_shortNumber_key" ON "requisition_submissions"("shortNumber");
CREATE INDEX "requisition_submissions_authorUserId_createdAt_idx" ON "requisition_submissions"("authorUserId", "createdAt" DESC);
CREATE INDEX "requisition_submissions_status_submittedAt_idx" ON "requisition_submissions"("status", "submittedAt");
CREATE INDEX "requisition_submissions_shortNumber_idx" ON "requisition_submissions"("shortNumber");

CREATE INDEX "requisition_lines_submissionId_idx" ON "requisition_lines"("submissionId");
CREATE INDEX "requisition_lines_purposeId_idx" ON "requisition_lines"("purposeId");
CREATE INDEX "requisition_lines_schemeId_idx" ON "requisition_lines"("schemeId");
CREATE INDEX "requisition_lines_firstDecision_idx" ON "requisition_lines"("firstDecision");
CREATE INDEX "requisition_lines_financeDecision_idx" ON "requisition_lines"("financeDecision");

CREATE INDEX "requisition_files_submissionId_idx" ON "requisition_files"("submissionId");

CREATE UNIQUE INDEX "requisition_payouts_submissionId_key" ON "requisition_payouts"("submissionId");

CREATE INDEX "requisition_nudges_submissionId_idx" ON "requisition_nudges"("submissionId");
CREATE INDEX "requisition_nudges_targetUserId_idx" ON "requisition_nudges"("targetUserId");

CREATE INDEX "requisition_activity_events_submissionId_createdAt_idx" ON "requisition_activity_events"("submissionId", "createdAt");
CREATE INDEX "requisition_activity_events_lineId_idx" ON "requisition_activity_events"("lineId");
CREATE INDEX "requisition_activity_events_actorUserId_idx" ON "requisition_activity_events"("actorUserId");
CREATE INDEX "requisition_activity_events_entityType_idx" ON "requisition_activity_events"("entityType");

-- AddForeignKey
ALTER TABLE "requisition_lines" ADD CONSTRAINT "requisition_lines_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "requisition_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "requisition_lines" ADD CONSTRAINT "requisition_lines_purposeId_fkey" FOREIGN KEY ("purposeId") REFERENCES "requisition_purposes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "requisition_lines" ADD CONSTRAINT "requisition_lines_schemeId_fkey" FOREIGN KEY ("schemeId") REFERENCES "schemes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "requisition_files" ADD CONSTRAINT "requisition_files_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "requisition_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "requisition_payouts" ADD CONSTRAINT "requisition_payouts_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "requisition_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "requisition_nudges" ADD CONSTRAINT "requisition_nudges_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "requisition_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "requisition_activity_events" ADD CONSTRAINT "requisition_activity_events_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "requisition_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "requisition_activity_events" ADD CONSTRAINT "requisition_activity_events_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "requisition_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed default purposes (optional)
INSERT INTO "requisition_purposes" ("name", "nameNormalized", "isActive", "createdBy") VALUES
  ('Travel Expenses', 'travel expenses', true, 'system'),
  ('Fuel', 'fuel', true, 'system'),
  ('Office Supplies', 'office supplies', true, 'system'),
  ('Client Entertainment', 'client entertainment', true, 'system'),
  ('Utilities', 'utilities', true, 'system')
ON CONFLICT ("nameNormalized") DO NOTHING;

-- Add requisition SMS nudge setting to system_settings if using that approach
-- (Will be handled in T018 if system_settings approach is chosen)
