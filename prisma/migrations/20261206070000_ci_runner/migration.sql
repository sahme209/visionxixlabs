-- V19 Runner: test jobs that run on a workspace's own server (lib/ci).
ALTER TABLE "HostingServer" ADD COLUMN "ciEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "HostingServer" ADD COLUMN "ciCpus" INTEGER NOT NULL DEFAULT 2;
ALTER TABLE "HostingServer" ADD COLUMN "ciMemoryMb" INTEGER NOT NULL DEFAULT 10240;

CREATE TABLE "CiJob" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "prNumber" INTEGER,
    "event" TEXT NOT NULL,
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
    "statusPosted" TEXT,
    "githubDurationMs" INTEGER,
    "githubWorkflow" TEXT,
    "githubComparedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CiJob_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CiJob_organizationId_repositoryId_commitSha_key" ON "CiJob"("organizationId", "repositoryId", "commitSha");
CREATE INDEX "CiJob_status_createdAt_idx" ON "CiJob"("status", "createdAt");
CREATE INDEX "CiJob_organizationId_createdAt_idx" ON "CiJob"("organizationId", "createdAt");
