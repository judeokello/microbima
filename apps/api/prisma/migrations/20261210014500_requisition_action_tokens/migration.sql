-- CreateTable
CREATE TABLE "requisition_action_tokens" (
    "id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "submissionId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "targetUserId" UUID NOT NULL,
    "used" BOOLEAN NOT NULL DEFAULT false,
    "usedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "requisition_action_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "requisition_action_tokens_token_key" ON "requisition_action_tokens"("token");

-- CreateIndex
CREATE INDEX "requisition_action_tokens_submissionId_idx" ON "requisition_action_tokens"("submissionId");

-- CreateIndex
CREATE INDEX "requisition_action_tokens_targetUserId_idx" ON "requisition_action_tokens"("targetUserId");
