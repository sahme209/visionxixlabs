-- V19-run hosting servers (paid add-on). Additive: two new tables, no change to existing rows.
CREATE TABLE "ManagedServer" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "hostingServerId" TEXT,
    "instanceId" TEXT,
    "machineState" TEXT NOT NULL DEFAULT 'none',
    "generation" INTEGER NOT NULL DEFAULT 0,
    "lastReconciledAt" TIMESTAMP(3),
    "lastError" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "lastReminderFor" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ManagedServer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ManagedServerPeriod" (
    "id" TEXT NOT NULL,
    "managedServerId" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ManagedServerPeriod_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ManagedServer_hostingServerId_key" ON "ManagedServer"("hostingServerId");
CREATE UNIQUE INDEX "ManagedServer_organizationId_name_key" ON "ManagedServer"("organizationId", "name");
CREATE INDEX "ManagedServer_organizationId_idx" ON "ManagedServer"("organizationId");
CREATE INDEX "ManagedServer_deletedAt_idx" ON "ManagedServer"("deletedAt");
CREATE UNIQUE INDEX "ManagedServerPeriod_purchaseId_key" ON "ManagedServerPeriod"("purchaseId");
CREATE INDEX "ManagedServerPeriod_managedServerId_idx" ON "ManagedServerPeriod"("managedServerId");

ALTER TABLE "ManagedServerPeriod" ADD CONSTRAINT "ManagedServerPeriod_managedServerId_fkey" FOREIGN KEY ("managedServerId") REFERENCES "ManagedServer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
