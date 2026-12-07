-- Deploy lanes: one deploy at a time per environment, a queue, and a who-did-what-when log.
ALTER TABLE "Environment" ADD COLUMN "laneMode" TEXT NOT NULL DEFAULT 'off';
ALTER TABLE "Environment" ADD COLUMN "laneMaxHoldMinutes" INTEGER NOT NULL DEFAULT 60;

CREATE TABLE "DeployLaneClaim" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'waiting',
    "repositoryFullName" TEXT NOT NULL,
    "ref" TEXT,
    "commitSha" TEXT,
    "runId" TEXT,
    "githubEnvironment" TEXT,
    "executionId" TEXT,
    "actorUserId" TEXT,
    "actorLabel" TEXT NOT NULL,
    "isRollback" BOOLEAN NOT NULL DEFAULT false,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "turnAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,
    "endedByUserId" TEXT,
    CONSTRAINT "DeployLaneClaim_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DeployLaneClaim_organizationId_environmentId_state_idx" ON "DeployLaneClaim"("organizationId", "environmentId", "state");
CREATE INDEX "DeployLaneClaim_organizationId_runId_idx" ON "DeployLaneClaim"("organizationId", "runId");
CREATE INDEX "DeployLaneClaim_organizationId_requestedAt_idx" ON "DeployLaneClaim"("organizationId", "requestedAt");

CREATE TABLE "DeployLaneEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "claimId" TEXT,
    "kind" TEXT NOT NULL,
    "actorLabel" TEXT NOT NULL,
    "repositoryFullName" TEXT,
    "ref" TEXT,
    "runId" TEXT,
    "detail" TEXT NOT NULL,
    "dedupeKey" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeployLaneEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DeployLaneEvent_organizationId_environmentId_at_idx" ON "DeployLaneEvent"("organizationId", "environmentId", "at");
CREATE INDEX "DeployLaneEvent_organizationId_at_idx" ON "DeployLaneEvent"("organizationId", "at");
CREATE UNIQUE INDEX "DeployLaneEvent_organizationId_dedupeKey_key" ON "DeployLaneEvent"("organizationId", "dedupeKey");
