-- Agent routines: a person's scheduled Agent tasks and watches. Additive only.
CREATE TABLE "AgentRoutine" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "instruction" TEXT NOT NULL,
    "cadence" TEXT NOT NULL,
    "atHour" INTEGER NOT NULL DEFAULT 9,
    "atMinute" INTEGER NOT NULL DEFAULT 0,
    "dayOfWeek" INTEGER NOT NULL DEFAULT 1,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastSummary" TEXT,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "runCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentRoutine_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentRoutine_enabled_nextRunAt_idx" ON "AgentRoutine"("enabled", "nextRunAt");
CREATE INDEX "AgentRoutine_organizationId_createdByUserId_idx" ON "AgentRoutine"("organizationId", "createdByUserId");
