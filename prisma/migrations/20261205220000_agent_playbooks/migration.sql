-- Playbooks people teach the Agent by doing a task in the desktop app once. Additive only.
CREATE TABLE IF NOT EXISTS "AgentPlaybook" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "stepsJson" JSONB NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AgentPlaybook_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AgentPlaybook_organizationId_name_key" ON "AgentPlaybook"("organizationId", "name");
CREATE INDEX IF NOT EXISTS "AgentPlaybook_organizationId_updatedAt_idx" ON "AgentPlaybook"("organizationId", "updatedAt");
