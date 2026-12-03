-- Git triggers: deploy on push, or when a workflow succeeds on a branch, through a chosen API key.
CREATE TABLE "PushDeployTrigger" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "branch" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "event" TEXT NOT NULL DEFAULT 'push',
    "workflowName" TEXT,
    "apiKeyId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastFiredAt" TIMESTAMP(3),
    "lastOutcome" TEXT,
    "lastCommitSha" TEXT,
    CONSTRAINT "PushDeployTrigger_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PushDeployTrigger_target_key" ON "PushDeployTrigger"("organizationId", "repositoryFullName", "branch", "environmentId");
CREATE INDEX "PushDeployTrigger_repositoryFullName_idx" ON "PushDeployTrigger"("repositoryFullName");
