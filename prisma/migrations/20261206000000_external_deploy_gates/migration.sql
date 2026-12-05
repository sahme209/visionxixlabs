-- Native deploy gating for other CI/CD systems: one row per waiting Azure DevOps check.
CREATE TABLE "ExternalDeployGate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "gatewayRequestId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalKey" TEXT NOT NULL,
    "callbackEncrypted" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'waiting',
    "result" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "reportedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExternalDeployGate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExternalDeployGate_provider_externalKey_key" ON "ExternalDeployGate"("provider", "externalKey");
CREATE INDEX "ExternalDeployGate_state_nextAttemptAt_idx" ON "ExternalDeployGate"("state", "nextAttemptAt");
CREATE INDEX "ExternalDeployGate_gatewayRequestId_idx" ON "ExternalDeployGate"("gatewayRequestId");
CREATE INDEX "ExternalDeployGate_organizationId_createdAt_idx" ON "ExternalDeployGate"("organizationId", "createdAt");
