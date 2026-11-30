-- Approval requests for deployments to environments with an approval rule.
CREATE TABLE "DeployApprovalRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "requiredApprovals" INTEGER NOT NULL,
    "approvals" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "decidedNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "usedByExecutionId" TEXT,

    CONSTRAINT "DeployApprovalRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DeployApprovalRequest_organizationId_status_createdAt_idx" ON "DeployApprovalRequest"("organizationId", "status", "createdAt");
CREATE INDEX "DeployApprovalRequest_target_idx" ON "DeployApprovalRequest"("organizationId", "environmentId", "repositoryFullName", "commitSha");
