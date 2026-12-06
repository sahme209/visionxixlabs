-- V19 Watch: watched services, HTTP checks, their results per release, actions taken on failing releases, status pages.
CREATE TABLE "WatchService" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "hostingAppId" TEXT,
    "rollbackMode" TEXT NOT NULL DEFAULT 'notify',
    "windowMinutes" INTEGER NOT NULL DEFAULT 30,
    "rollbackUserId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WatchService_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WatchService_organizationId_idx" ON "WatchService"("organizationId");

CREATE TABLE "WatchCheck" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'GET',
    "expectStatusMin" INTEGER NOT NULL DEFAULT 200,
    "expectStatusMax" INTEGER NOT NULL DEFAULT 399,
    "mustContain" TEXT,
    "timeoutMs" INTEGER NOT NULL DEFAULT 5000,
    "intervalMinutes" INTEGER NOT NULL DEFAULT 5,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "lastOk" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WatchCheck_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WatchCheck_organizationId_serviceId_idx" ON "WatchCheck"("organizationId", "serviceId");
CREATE INDEX "WatchCheck_enabled_lastRunAt_idx" ON "WatchCheck"("enabled", "lastRunAt");

CREATE TABLE "WatchSample" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ok" BOOLEAN NOT NULL,
    "statusCode" INTEGER,
    "latencyMs" INTEGER,
    "failure" TEXT,
    "executionId" TEXT,
    CONSTRAINT "WatchSample_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WatchSample_checkId_at_idx" ON "WatchSample"("checkId", "at");
CREATE INDEX "WatchSample_serviceId_at_idx" ON "WatchSample"("serviceId", "at");
CREATE INDEX "WatchSample_organizationId_at_idx" ON "WatchSample"("organizationId", "at");

CREATE TABLE "WatchTrigger" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "executionId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "detail" TEXT,
    "rollbackExecutionId" TEXT,
    "reasons" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WatchTrigger_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WatchTrigger_serviceId_executionId_key" ON "WatchTrigger"("serviceId", "executionId");
CREATE INDEX "WatchTrigger_organizationId_createdAt_idx" ON "WatchTrigger"("organizationId", "createdAt");

CREATE TABLE "WatchStatusPage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "serviceIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "published" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WatchStatusPage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WatchStatusPage_slug_key" ON "WatchStatusPage"("slug");
CREATE INDEX "WatchStatusPage_organizationId_idx" ON "WatchStatusPage"("organizationId");
