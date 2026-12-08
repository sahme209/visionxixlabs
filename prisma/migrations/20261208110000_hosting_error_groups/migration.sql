-- V19 Hosting errors grouped into issues: each runtime error line carries its issue's fingerprint, and one row per
-- app environment and issue keeps the count, first and last seen, and status (kept 30 days after it was last seen).
ALTER TABLE "HostingRuntimeLog" ADD COLUMN "fingerprint" TEXT;

CREATE INDEX "HostingRuntimeLog_organizationId_fingerprint_at_idx" ON "HostingRuntimeLog"("organizationId", "fingerprint", "at");

CREATE TABLE "HostingErrorGroup" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "appId" TEXT,
    "slot" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "sample" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "firstRolloutId" TEXT,
    "lastRolloutId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "statusAt" TIMESTAMP(3),
    "statusBy" TEXT,

    CONSTRAINT "HostingErrorGroup_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HostingErrorGroup_organizationId_slot_fingerprint_key" ON "HostingErrorGroup"("organizationId", "slot", "fingerprint");
CREATE INDEX "HostingErrorGroup_organizationId_appId_lastSeenAt_idx" ON "HostingErrorGroup"("organizationId", "appId", "lastSeenAt");
CREATE INDEX "HostingErrorGroup_lastSeenAt_idx" ON "HostingErrorGroup"("lastSeenAt");
