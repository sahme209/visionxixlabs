-- Universal change safety: any change type held to deployment gates, and changes seen in cloud
-- audit logs matched against V19 (bypass detection). Additive only.
CREATE TABLE "GovernedChange" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "blastRadiusPercent" INTEGER NOT NULL,
    "risk" TEXT NOT NULL,
    "riskReasons" JSONB NOT NULL DEFAULT '[]',
    "destructive" BOOLEAN NOT NULL DEFAULT false,
    "rollbackPlan" TEXT,
    "executorIdentity" TEXT,
    "changeTicket" TEXT,
    "submittedByApiKeyId" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "agentId" TEXT,
    "emergency" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL,
    "blockedReason" TEXT,
    "approvalRequestId" TEXT,
    "verification" JSONB,
    "appliedAt" TIMESTAMP(3),
    "outcomeAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GovernedChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "GovernedChange_organizationId_createdAt_idx" ON "GovernedChange"("organizationId", "createdAt");
CREATE INDEX "GovernedChange_organizationId_environmentId_target_contentHash_idx" ON "GovernedChange"("organizationId", "environmentId", "target", "contentHash");

CREATE TABLE "ObservedChange" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "explained" BOOLEAN NOT NULL,
    "explainedBy" TEXT,
    "explainedById" TEXT,
    "reason" TEXT NOT NULL,
    "acknowledgedBy" TEXT,
    "acknowledgedNote" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ObservedChange_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ObservedChange_organizationId_provider_eventId_key" ON "ObservedChange"("organizationId", "provider", "eventId");
CREATE INDEX "ObservedChange_organizationId_explained_occurredAt_idx" ON "ObservedChange"("organizationId", "explained", "occurredAt");
