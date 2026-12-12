-- V19 Watch outages and alerts: a check that is down alerts at any time, not only after a release.
CREATE TABLE "WatchOutage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "checkName" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "failure" TEXT,
    "statusCode" INTEGER,
    "failedRuns" INTEGER NOT NULL DEFAULT 0,
    "executionId" TEXT,
    "delivered" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "closedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WatchOutage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WatchOutage_organizationId_startedAt_idx" ON "WatchOutage"("organizationId", "startedAt");
CREATE INDEX "WatchOutage_checkId_resolvedAt_idx" ON "WatchOutage"("checkId", "resolvedAt");
CREATE INDEX "WatchOutage_serviceId_startedAt_idx" ON "WatchOutage"("serviceId", "startedAt");
-- One open outage per check, enforced by the database so overlapping runs cannot open two.
CREATE UNIQUE INDEX "WatchOutage_one_open_per_check" ON "WatchOutage"("checkId") WHERE "resolvedAt" IS NULL;

CREATE TABLE "WatchAlertSettings" (
    "organizationId" TEXT NOT NULL,
    "email" BOOLEAN NOT NULL DEFAULT true,
    "slackUrl" TEXT,
    "webhookUrl" TEXT,
    "webhookSecret" TEXT,
    "afterFailures" INTEGER NOT NULL DEFAULT 2,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchAlertSettings_pkey" PRIMARY KEY ("organizationId")
);

CREATE TABLE "WatchAlertMute" (
    "serviceId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "until" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WatchAlertMute_pkey" PRIMARY KEY ("serviceId")
);

CREATE INDEX "WatchAlertMute_organizationId_idx" ON "WatchAlertMute"("organizationId");
