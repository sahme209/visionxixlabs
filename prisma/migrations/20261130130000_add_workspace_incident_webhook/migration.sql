-- Per-workspace incident webhook endpoints (PagerDuty / Opsgenie) for incident auto-freeze.
CREATE TABLE "WorkspaceIncidentWebhook" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "encryptedSecret" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastReceivedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "WorkspaceIncidentWebhook_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WorkspaceIncidentWebhook_organizationId_idx" ON "WorkspaceIncidentWebhook"("organizationId");
