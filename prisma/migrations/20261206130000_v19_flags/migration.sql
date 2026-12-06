-- V19 Flags: governed feature flags served over OpenFeature (OFREP). Additive: three new tables, no change to existing rows.
-- CreateTable
CREATE TABLE "V19Flag" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL,
    "variants" JSONB NOT NULL,
    "defaultOnVariant" TEXT NOT NULL,
    "defaultOffVariant" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "V19Flag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "V19FlagState" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "flagId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "onVariant" TEXT NOT NULL,
    "offVariant" TEXT NOT NULL,
    "rolloutPercent" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "lastChangeId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "V19FlagState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "V19FlagFlip" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "flagId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "onVariant" TEXT NOT NULL,
    "offVariant" TEXT NOT NULL,
    "steps" INTEGER[],
    "stepMinutes" INTEGER NOT NULL DEFAULT 15,
    "autoRevert" BOOLEAN NOT NULL DEFAULT true,
    "reason" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "currentStep" INTEGER NOT NULL DEFAULT -1,
    "scheduledFor" TIMESTAMP(3),
    "nextStepAt" TIMESTAMP(3),
    "holdReason" TEXT,
    "blockedReason" TEXT,
    "blockedDetail" TEXT,
    "changeId" TEXT,
    "approvalRequestId" TEXT,
    "previousState" JSONB NOT NULL,
    "revertedReason" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "V19FlagFlip_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "V19Flag_organizationId_idx" ON "V19Flag"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "V19Flag_organizationId_key_key" ON "V19Flag"("organizationId", "key");

-- CreateIndex
CREATE INDEX "V19FlagState_organizationId_environmentId_idx" ON "V19FlagState"("organizationId", "environmentId");

-- CreateIndex
CREATE UNIQUE INDEX "V19FlagState_flagId_environmentId_key" ON "V19FlagState"("flagId", "environmentId");

-- CreateIndex
CREATE INDEX "V19FlagFlip_organizationId_status_idx" ON "V19FlagFlip"("organizationId", "status");

-- CreateIndex
CREATE INDEX "V19FlagFlip_flagId_environmentId_createdAt_idx" ON "V19FlagFlip"("flagId", "environmentId", "createdAt");

