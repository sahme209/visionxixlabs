-- Approval hand-offs: an approver hands a deploy approval to the V19 Agent, which approves on their behalf once every condition holds.
ALTER TABLE "WorkspaceAgentIdentity" ADD COLUMN IF NOT EXISTS "approvalHandoffs" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "ApprovalHandoff" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "grantedBy" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "requestId" TEXT,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT,
    "note" TEXT NOT NULL,
    "seenReach" JSONB,
    "limits" JSONB NOT NULL DEFAULT '{}',
    "maxUses" INTEGER NOT NULL DEFAULT 1,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'active',
    "endedReason" TEXT,
    "endedAt" TIMESTAMP(3),
    "revokedBy" TEXT,
    "lastCheckAt" TIMESTAMP(3),
    "lastCheck" JSONB,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApprovalHandoff_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ApprovalHandoff_organizationId_status_idx" ON "ApprovalHandoff"("organizationId", "status");
CREATE INDEX IF NOT EXISTS "ApprovalHandoff_status_expiresAt_idx" ON "ApprovalHandoff"("status", "expiresAt");
CREATE INDEX IF NOT EXISTS "ApprovalHandoff_organizationId_requestId_idx" ON "ApprovalHandoff"("organizationId", "requestId");
