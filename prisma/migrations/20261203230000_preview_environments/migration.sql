-- Preview environments: a short-lived dev environment per same-repository pull request.
CREATE TABLE "PreviewEnvironmentRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "workflowFile" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "requiredLabel" TEXT,
    "ttlHours" INTEGER NOT NULL DEFAULT 72,
    "maxActive" INTEGER NOT NULL DEFAULT 10,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PreviewEnvironmentRule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PreviewEnvironmentRule_repo_key" ON "PreviewEnvironmentRule"("organizationId", "repositoryFullName");

CREATE TABLE "PreviewEnvironment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "pullRequestNumber" INTEGER NOT NULL,
    "environmentId" TEXT NOT NULL,
    "headRef" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "lastDeployedSha" TEXT,
    "lastOutcome" TEXT,
    "lastExecutionId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "PreviewEnvironment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PreviewEnvironment_pr_key" ON "PreviewEnvironment"("ruleId", "pullRequestNumber");
CREATE INDEX "PreviewEnvironment_due_idx" ON "PreviewEnvironment"("status", "expiresAt");
CREATE INDEX "PreviewEnvironment_org_idx" ON "PreviewEnvironment"("organizationId");
