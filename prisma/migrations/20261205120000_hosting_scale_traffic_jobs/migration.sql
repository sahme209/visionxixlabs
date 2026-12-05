-- V19 Hosting: scaling, Git auto-deploy, deploy hooks, scheduled jobs, app variables, traffic and uptime, events.
ALTER TABLE "HostingApp" ADD COLUMN "variables" JSONB;
ALTER TABLE "HostingApp" ADD COLUMN "jobs" JSONB;

ALTER TABLE "HostingTarget" ADD COLUMN "instances" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "HostingTarget" ADD COLUMN "cpuLimit" DOUBLE PRECISION;
ALTER TABLE "HostingTarget" ADD COLUMN "memoryLimitMb" INTEGER;
ALTER TABLE "HostingTarget" ADD COLUMN "autoDeployBranch" TEXT;
ALTER TABLE "HostingTarget" ADD COLUMN "autoDeployUserId" TEXT;
ALTER TABLE "HostingTarget" ADD COLUMN "deployHookHash" TEXT;
ALTER TABLE "HostingTarget" ADD COLUMN "deployHookUserId" TEXT;
ALTER TABLE "HostingTarget" ADD COLUMN "deployHookBranch" TEXT;
ALTER TABLE "HostingTarget" ADD COLUMN "runJobs" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "HostingTarget_deployHookHash_key" ON "HostingTarget"("deployHookHash");

CREATE TABLE "HostingSlotSample" (
    "id" BIGSERIAL NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "status2xx" INTEGER NOT NULL DEFAULT 0,
    "status3xx" INTEGER NOT NULL DEFAULT 0,
    "status4xx" INTEGER NOT NULL DEFAULT 0,
    "status5xx" INTEGER NOT NULL DEFAULT 0,
    "p50Ms" INTEGER,
    "p95Ms" INTEGER,
    "p99Ms" INTEGER,
    "bytesOut" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "topPaths" JSONB,
    "probeOk" BOOLEAN,
    "probeMs" INTEGER,
    CONSTRAINT "HostingSlotSample_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HostingSlotSample_serverId_slot_at_idx" ON "HostingSlotSample"("serverId", "slot", "at");
CREATE INDEX "HostingSlotSample_organizationId_slot_at_idx" ON "HostingSlotSample"("organizationId", "slot", "at");
CREATE INDEX "HostingSlotSample_at_idx" ON "HostingSlotSample"("at");

CREATE TABLE "HostingEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "appId" TEXT,
    "slot" TEXT NOT NULL,
    "rolloutId" TEXT,
    "kind" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HostingEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HostingEvent_organizationId_at_idx" ON "HostingEvent"("organizationId", "at");
CREATE INDEX "HostingEvent_appId_at_idx" ON "HostingEvent"("appId", "at");

CREATE TABLE "HostingJobRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "exitCode" INTEGER,
    "requestedByUserId" TEXT,
    "logTail" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HostingJobRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HostingJobRun_appId_createdAt_idx" ON "HostingJobRun"("appId", "createdAt");
CREATE INDEX "HostingJobRun_serverId_status_idx" ON "HostingJobRun"("serverId", "status");
