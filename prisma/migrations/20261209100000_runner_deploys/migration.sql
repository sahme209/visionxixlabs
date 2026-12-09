-- V19 Runner governed deploys (lib/runnerDeploy)
CREATE TABLE "RunnerDeployTarget" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RunnerDeployTarget_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RunnerDeployTarget_environmentId_repositoryFullName_key" ON "RunnerDeployTarget"("environmentId", "repositoryFullName");
CREATE INDEX "RunnerDeployTarget_organizationId_idx" ON "RunnerDeployTarget"("organizationId");

CREATE TABLE "RunnerDeployJob" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "executionId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "pipeline" JSONB NOT NULL,
    "skippedVariables" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rollbackOf" TEXT,
    "claimedAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "exitCode" INTEGER,
    "steps" JSONB,
    "logTail" TEXT,
    "reason" TEXT,
    "failedStep" TEXT,
    "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
    "triggeredByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RunnerDeployJob_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RunnerDeployJob_executionId_key" ON "RunnerDeployJob"("executionId");
CREATE INDEX "RunnerDeployJob_organizationId_createdAt_idx" ON "RunnerDeployJob"("organizationId", "createdAt");
CREATE INDEX "RunnerDeployJob_serverId_status_createdAt_idx" ON "RunnerDeployJob"("serverId", "status", "createdAt");
CREATE INDEX "RunnerDeployJob_status_leaseExpiresAt_idx" ON "RunnerDeployJob"("status", "leaseExpiresAt");
