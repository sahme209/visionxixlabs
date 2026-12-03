-- V19 Hosting apps: builds from the repository's Dockerfile, pull-request previews, live logs and server metrics.
ALTER TABLE "HostingServer" ADD COLUMN "routeStatus" JSONB;

ALTER TABLE "HostingTarget" ADD COLUMN "appId" TEXT;
ALTER TABLE "HostingTarget" ADD COLUMN "buildMode" TEXT NOT NULL DEFAULT 'image';
ALTER TABLE "HostingTarget" ADD COLUMN "dockerfilePath" TEXT;

ALTER TABLE "HostingRollout" ALTER COLUMN "targetId" DROP NOT NULL;
ALTER TABLE "HostingRollout" ALTER COLUMN "environmentId" DROP NOT NULL;
ALTER TABLE "HostingRollout" ALTER COLUMN "executionId" DROP NOT NULL;
ALTER TABLE "HostingRollout" ADD COLUMN "appId" TEXT;
ALTER TABLE "HostingRollout" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'release';
ALTER TABLE "HostingRollout" ADD COLUMN "pullRequestNumber" INTEGER;
ALTER TABLE "HostingRollout" ADD COLUMN "pullRequestTitle" TEXT;
ALTER TABLE "HostingRollout" ADD COLUMN "branch" TEXT;
ALTER TABLE "HostingRollout" ADD COLUMN "buildMode" TEXT NOT NULL DEFAULT 'image';
ALTER TABLE "HostingRollout" ADD COLUMN "dockerfilePath" TEXT;
ALTER TABLE "HostingRollout" ADD COLUMN "builtImageId" TEXT;
ALTER TABLE "HostingRollout" ADD COLUMN "triggeredByUserId" TEXT;
ALTER TABLE "HostingRollout" ADD COLUMN "logsWatchedUntil" TIMESTAMP(3);
ALTER TABLE "HostingRollout" ADD COLUMN "removedAt" TIMESTAMP(3);
CREATE INDEX "HostingRollout_organizationId_appId_createdAt_idx" ON "HostingRollout"("organizationId", "appId", "createdAt");

CREATE TABLE "HostingApp" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "buildMode" TEXT NOT NULL DEFAULT 'dockerfile',
    "dockerfilePath" TEXT NOT NULL DEFAULT 'Dockerfile',
    "imageRepository" TEXT NOT NULL DEFAULT '',
    "port" INTEGER NOT NULL DEFAULT 3000,
    "healthPath" TEXT NOT NULL DEFAULT '/',
    "secretNames" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "previewsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "previewServerId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostingApp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HostingApp_organizationId_slug_key" ON "HostingApp"("organizationId", "slug");
CREATE UNIQUE INDEX "HostingApp_organizationId_repositoryFullName_key" ON "HostingApp"("organizationId", "repositoryFullName");
CREATE INDEX "HostingApp_organizationId_idx" ON "HostingApp"("organizationId");

CREATE TABLE "HostingLogChunk" (
    "id" BIGSERIAL NOT NULL,
    "organizationId" TEXT NOT NULL,
    "rolloutId" TEXT NOT NULL,
    "stream" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HostingLogChunk_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HostingLogChunk_rolloutId_id_idx" ON "HostingLogChunk"("rolloutId", "id");
CREATE INDEX "HostingLogChunk_createdAt_idx" ON "HostingLogChunk"("createdAt");

CREATE TABLE "HostingMetricSample" (
    "id" BIGSERIAL NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cpuPercent" DOUBLE PRECISION NOT NULL,
    "memoryUsedMb" INTEGER NOT NULL,
    "memoryTotalMb" INTEGER NOT NULL,
    "diskUsedMb" INTEGER NOT NULL,
    "diskTotalMb" INTEGER NOT NULL,
    "apps" JSONB,

    CONSTRAINT "HostingMetricSample_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HostingMetricSample_serverId_at_idx" ON "HostingMetricSample"("serverId", "at");
