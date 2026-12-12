-- V19 Hosting persistent disk backups (round BC): per environment and server, what the agent last reported.
CREATE TABLE "HostingDiskState" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "backups" JSONB,
    "lastBackupAt" TIMESTAMP(3),
    "lastBackupError" TEXT,
    "backupRequestedAt" TIMESTAMP(3),
    "restoreRequest" JSONB,
    "lastRestoreAt" TIMESTAMP(3),
    "lastRestoreError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "HostingDiskState_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HostingDiskState_serverId_slot_key" ON "HostingDiskState"("serverId", "slot");
CREATE INDEX "HostingDiskState_organizationId_appId_idx" ON "HostingDiskState"("organizationId", "appId");
