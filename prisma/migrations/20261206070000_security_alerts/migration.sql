-- Security alerts: sensitive changes derived from the audit log, emailed to owners and admins.
CREATE TABLE "SecurityAlert" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "actorUserId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "notifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityAlert_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SecurityAlertSetting" (
    "organizationId" TEXT NOT NULL,
    "emailEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecurityAlertSetting_pkey" PRIMARY KEY ("organizationId")
);

CREATE UNIQUE INDEX "SecurityAlert_sourceKey_key" ON "SecurityAlert"("sourceKey");
CREATE INDEX "SecurityAlert_organizationId_occurredAt_idx" ON "SecurityAlert"("organizationId", "occurredAt");
CREATE INDEX "SecurityAlert_notifiedAt_createdAt_idx" ON "SecurityAlert"("notifiedAt", "createdAt");

-- The five-minute scan reads recent rows of a few kinds across all workspaces.
CREATE INDEX "AuditEvent_kind_createdAt_idx" ON "AuditEvent"("kind", "createdAt");
CREATE INDEX "SecureAuditRecord_action_createdAt_idx" ON "SecureAuditRecord"("action", "createdAt");
