-- Deploy rules can require a person's independent approval for changes written by AI coding agents,
-- and workspaces can add the identities their agents use.
ALTER TABLE "BranchEnvironmentPolicy" ADD COLUMN "requireHumanReviewForAgentChanges" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "AgentIdentity" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "vendor" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentIdentity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentIdentity_organizationId_kind_value_key" ON "AgentIdentity"("organizationId", "kind", "value");
CREATE INDEX "AgentIdentity_organizationId_idx" ON "AgentIdentity"("organizationId");
