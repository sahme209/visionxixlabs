-- Audit retention and legal hold
ALTER TABLE "AuditSeal" ADD COLUMN IF NOT EXISTS "purgedAt" TIMESTAMP(3);
ALTER TABLE "AuditSeal" ADD COLUMN IF NOT EXISTS "purgedEventCount" INTEGER;
ALTER TABLE "AuditSeal" ADD COLUMN IF NOT EXISTS "purgedRecordCount" INTEGER;
ALTER TABLE "AuditSeal" ADD COLUMN IF NOT EXISTS "purgeSignature" TEXT;

CREATE TABLE IF NOT EXISTS "AuditRetentionPolicy" (
    "organizationId" TEXT NOT NULL,
    "retentionDays" INTEGER,
    "pendingRetentionDays" INTEGER,
    "pendingEffectiveAt" TIMESTAMP(3),
    "requireStreamed" BOOLEAN NOT NULL DEFAULT true,
    "updatedByUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "lastRunPurged" INTEGER NOT NULL DEFAULT 0,
    "lastRunStoppedBy" TEXT,
    CONSTRAINT "AuditRetentionPolicy_pkey" PRIMARY KEY ("organizationId")
);

CREATE TABLE IF NOT EXISTS "AuditLegalHold" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "matter" TEXT,
    "fromDate" TIMESTAMP(3),
    "toDate" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "releasedByUserId" TEXT,
    "releaseNote" TEXT,
    CONSTRAINT "AuditLegalHold_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AuditLegalHold_organizationId_releasedAt_idx" ON "AuditLegalHold"("organizationId", "releasedAt");
ALTER TABLE "AuditStream" ADD COLUMN IF NOT EXISTS "deliveredFrom" TIMESTAMP(3);
