-- V19 Hosting: CLI folder deploys, one-click Postgres/Redis with backups, web analytics.
CREATE TABLE "HostingUpload" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "rolloutId" TEXT,
    "bytes" BYTEA NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "apiKeyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HostingUpload_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HostingUpload_rolloutId_key" ON "HostingUpload"("rolloutId");
CREATE INDEX "HostingUpload_organizationId_appId_createdAt_idx" ON "HostingUpload"("organizationId", "appId", "createdAt");

CREATE TABLE "HostingDatabase" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "environmentId" TEXT,
    "kind" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordCiphertext" TEXT NOT NULL,
    "appIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "envVar" TEXT NOT NULL,
    "backupsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "backupHourUtc" INTEGER NOT NULL DEFAULT 3,
    "backupKeep" INTEGER NOT NULL DEFAULT 7,
    "backups" JSONB,
    "lastBackupAt" TIMESTAMP(3),
    "lastBackupError" TEXT,
    "backupRequestedAt" TIMESTAMP(3),
    "restoreRequest" JSONB,
    "lastRestoreAt" TIMESTAMP(3),
    "lastRestoreError" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "HostingDatabase_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HostingDatabase_organizationId_slug_key" ON "HostingDatabase"("organizationId", "slug");
CREATE INDEX "HostingDatabase_serverId_idx" ON "HostingDatabase"("serverId");

CREATE TABLE "HostingAnalyticsSample" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "pageViews" INTEGER NOT NULL,
    "visitors" INTEGER NOT NULL,
    "topPages" JSONB NOT NULL,
    "referrers" JSONB NOT NULL,
    "devices" JSONB NOT NULL,
    "browsers" JSONB NOT NULL,
    "os" JSONB NOT NULL,
    CONSTRAINT "HostingAnalyticsSample_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HostingAnalyticsSample_organizationId_slot_at_idx" ON "HostingAnalyticsSample"("organizationId", "slot", "at");
CREATE INDEX "HostingAnalyticsSample_serverId_at_idx" ON "HostingAnalyticsSample"("serverId", "at");
