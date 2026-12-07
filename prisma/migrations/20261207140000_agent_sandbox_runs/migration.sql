-- Agent sandbox runs: the V19 Agent runs commands on its own branches in the V19 Runner's container.
-- Additive only. Off for every server until an admin switches it on.
ALTER TABLE "HostingServer" ADD COLUMN "agentRunsEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "AgentSandboxRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "branch" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "pipeline" JSONB NOT NULL,
    "serverId" TEXT,
    "claimedAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "exitCode" INTEGER,
    "steps" JSONB,
    "logTail" TEXT,
    "reason" TEXT,
    "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentSandboxRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentSandboxRun_organizationId_status_createdAt_idx" ON "AgentSandboxRun"("organizationId", "status", "createdAt");
CREATE INDEX "AgentSandboxRun_organizationId_requestedByUserId_status_idx" ON "AgentSandboxRun"("organizationId", "requestedByUserId", "status");
CREATE INDEX "AgentSandboxRun_status_leaseExpiresAt_idx" ON "AgentSandboxRun"("status", "leaseExpiresAt");
