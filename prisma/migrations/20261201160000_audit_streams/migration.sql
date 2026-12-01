-- Audit log streaming to Splunk HEC, Datadog Logs or an HTTPS endpoint.
CREATE TABLE "AuditStream" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "site" TEXT,
    "tokenEncrypted" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "cursorAt" TIMESTAMP(3) NOT NULL,
    "cursorId" TEXT NOT NULL DEFAULT '',
    "deliveredCount" INTEGER NOT NULL DEFAULT 0,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "lastDeliveredAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuditStream_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AuditStream_organizationId_name_key" ON "AuditStream"("organizationId", "name");
CREATE INDEX "AuditStream_enabled_idx" ON "AuditStream"("enabled");
