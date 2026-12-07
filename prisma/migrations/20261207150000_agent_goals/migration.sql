-- Agent goals: background work toward a goal, off by default per workspace. Additive only.
ALTER TABLE "WorkspaceAgentIdentity" ADD COLUMN IF NOT EXISTS "backgroundGoals" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "AgentGoal" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "goal" TEXT NOT NULL,
    "repositoryFullName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "plan" JSONB,
    "notes" TEXT,
    "lastSummary" TEXT,
    "legCount" INTEGER NOT NULL DEFAULT 0,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "deadlineAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentGoal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AgentGoal_status_nextRunAt_idx" ON "AgentGoal"("status", "nextRunAt");
CREATE INDEX IF NOT EXISTS "AgentGoal_organizationId_createdByUserId_status_idx" ON "AgentGoal"("organizationId", "createdByUserId", "status");
