-- V19-hosted runners (lib/ci/hostedRunners.ts). Additive; off until V19_HOSTED_RUNNERS=on.
CREATE TABLE "HostedRunnerSetting" (
    "organizationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "speed" TEXT NOT NULL DEFAULT 'standard',
    "monthlyLimitCents" INTEGER NOT NULL DEFAULT 2000,
    "updatedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "HostedRunnerSetting_pkey" PRIMARY KEY ("organizationId")
);

CREATE TABLE "HostedRunnerMachine" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "speed" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "instanceId" TEXT,
    "hostingServerId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastBusyAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedReason" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "HostedRunnerMachine_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HostedRunnerMachine_organizationId_generation_key" ON "HostedRunnerMachine"("organizationId", "generation");
CREATE INDEX "HostedRunnerMachine_removedAt_idx" ON "HostedRunnerMachine"("removedAt");

CREATE TABLE "HostedRunCharge" (
    "ciJobId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "speed" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "holdCents" INTEGER,
    "cents" INTEGER NOT NULL DEFAULT 0,
    "seconds" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "sentence" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "HostedRunCharge_pkey" PRIMARY KEY ("ciJobId")
);
CREATE INDEX "HostedRunCharge_organizationId_status_idx" ON "HostedRunCharge"("organizationId", "status");
CREATE INDEX "HostedRunCharge_organizationId_createdAt_idx" ON "HostedRunCharge"("organizationId", "createdAt");
