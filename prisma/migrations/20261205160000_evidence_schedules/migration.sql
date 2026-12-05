-- Scheduled evidence delivery
CREATE TABLE IF NOT EXISTS "EvidenceSchedule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "framework" TEXT NOT NULL,
    "cadence" TEXT NOT NULL,
    "destinationStream" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastError" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EvidenceSchedule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "EvidenceSchedule_organizationId_name_key" ON "EvidenceSchedule"("organizationId", "name");
CREATE INDEX IF NOT EXISTS "EvidenceSchedule_enabled_nextRunAt_idx" ON "EvidenceSchedule"("enabled", "nextRunAt");

CREATE TABLE IF NOT EXISTS "EvidenceDelivery" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "scheduleName" TEXT NOT NULL,
    "framework" TEXT NOT NULL,
    "periodFrom" TIMESTAMP(3) NOT NULL,
    "periodTo" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL,
    "digest" TEXT,
    "signature" TEXT,
    "objectKey" TEXT,
    "error" TEXT,
    "trigger" TEXT NOT NULL DEFAULT 'schedule',
    "packJson" JSONB,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EvidenceDelivery_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "EvidenceDelivery_organizationId_createdAt_idx" ON "EvidenceDelivery"("organizationId", "createdAt");
CREATE INDEX IF NOT EXISTS "EvidenceDelivery_scheduleId_periodFrom_idx" ON "EvidenceDelivery"("scheduleId", "periodFrom");
