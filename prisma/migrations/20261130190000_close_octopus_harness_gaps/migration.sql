-- Approver groups, change-ticket gate, executable runbooks (additive; existing rows unchanged).
-- AlterTable
ALTER TABLE "DeployApprovalRequest" ADD COLUMN     "approverGroupId" TEXT;

-- AlterTable
ALTER TABLE "DeploymentExecution" ADD COLUMN     "changeTicket" TEXT;

-- AlterTable
ALTER TABLE "Environment" ADD COLUMN     "approverGroupId" TEXT,
ADD COLUMN     "changeTicketRule" JSONB;

-- AlterTable
ALTER TABLE "WorkspaceRunbook" ADD COLUMN     "environmentSlugs" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "executionRef" TEXT,
ADD COLUMN     "repositoryFullName" TEXT,
ADD COLUMN     "workflowFile" TEXT;

-- CreateTable
CREATE TABLE "ApproverGroup" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "memberUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApproverGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeTicketRecord" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "ticketKey" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "environmentSlug" TEXT,
    "commitSha" TEXT,
    "windowStart" TIMESTAMP(3),
    "windowEnd" TIMESTAMP(3),
    "approvedBy" TEXT,
    "ticketUrl" TEXT,
    "recordedByApiKeyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChangeTicketRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RunbookRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runbookId" TEXT NOT NULL,
    "runbookVersion" INTEGER NOT NULL,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "workflowFile" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "requiredApprovals" INTEGER NOT NULL,
    "approvals" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL,
    "conclusion" TEXT,
    "dispatchCommitSha" TEXT,
    "workflowRunId" TEXT,
    "workflowUrl" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "RunbookRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApproverGroup_organizationId_idx" ON "ApproverGroup"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "ApproverGroup_organizationId_slug_key" ON "ApproverGroup"("organizationId", "slug");

-- CreateIndex
CREATE INDEX "ChangeTicketRecord_organizationId_provider_ticketKey_create_idx" ON "ChangeTicketRecord"("organizationId", "provider", "ticketKey", "createdAt");

-- CreateIndex
CREATE INDEX "RunbookRun_organizationId_createdAt_idx" ON "RunbookRun"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "RunbookRun_organizationId_runbookId_idx" ON "RunbookRun"("organizationId", "runbookId");


