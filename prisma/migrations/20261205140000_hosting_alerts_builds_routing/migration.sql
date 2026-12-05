-- V19 Hosting: alerts, zero-config build settings, redirects/headers and preview passwords.
ALTER TABLE "HostingApp" ADD COLUMN "alerts" JSONB;
ALTER TABLE "HostingApp" ADD COLUMN "rootDirectory" TEXT NOT NULL DEFAULT '';
ALTER TABLE "HostingApp" ADD COLUMN "installCommand" TEXT;
ALTER TABLE "HostingApp" ADD COLUMN "buildCommand" TEXT;
ALTER TABLE "HostingApp" ADD COLUMN "startCommand" TEXT;
ALTER TABLE "HostingApp" ADD COLUMN "routing" JSONB;
ALTER TABLE "HostingApp" ADD COLUMN "previewPasswordHash" TEXT;

CREATE TABLE "HostingAlert" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "targetId" TEXT,
    "slot" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "resolvedSummary" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "delivered" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "HostingAlert_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HostingAlert_organizationId_startedAt_idx" ON "HostingAlert"("organizationId", "startedAt");
CREATE INDEX "HostingAlert_appId_startedAt_idx" ON "HostingAlert"("appId", "startedAt");
CREATE INDEX "HostingAlert_appId_slot_kind_state_idx" ON "HostingAlert"("appId", "slot", "kind", "state");
