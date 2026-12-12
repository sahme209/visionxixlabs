-- CreateTable
CREATE TABLE "WatchMetricCheck" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'lower_is_better',
    "warnPercent" INTEGER NOT NULL DEFAULT 20,
    "failPercent" INTEGER NOT NULL DEFAULT 50,
    "minChange" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "lastVerdict" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchMetricCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WatchMetricResult" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "executionId" TEXT,
    "canaryRolloutId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verdict" TEXT NOT NULL,
    "current" DOUBLE PRECISION,
    "baseline" DOUBLE PRECISION,
    "changePercent" DOUBLE PRECISION,
    "reason" TEXT NOT NULL,

    CONSTRAINT "WatchMetricResult_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WatchMetricCheck_organizationId_serviceId_idx" ON "WatchMetricCheck"("organizationId", "serviceId");

-- CreateIndex
CREATE INDEX "WatchMetricCheck_enabled_lastRunAt_idx" ON "WatchMetricCheck"("enabled", "lastRunAt");

-- CreateIndex
CREATE INDEX "WatchMetricResult_serviceId_executionId_at_idx" ON "WatchMetricResult"("serviceId", "executionId", "at");

-- CreateIndex
CREATE INDEX "WatchMetricResult_canaryRolloutId_at_idx" ON "WatchMetricResult"("canaryRolloutId", "at");

-- CreateIndex
CREATE INDEX "WatchMetricResult_organizationId_at_idx" ON "WatchMetricResult"("organizationId", "at");

