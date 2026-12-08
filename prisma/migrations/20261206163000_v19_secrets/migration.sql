-- V19 Secrets: versions, governed change requests and use records for the built-in secrets store.
-- Additive: six nullable/defaulted columns on ReleaseSecret and three new tables. Existing rows keep working (version 1).
ALTER TABLE "ReleaseSecret" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ReleaseSecret" ADD COLUMN "fingerprint" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ReleaseSecret" ADD COLUMN "rotatedAt" TIMESTAMP(3);
ALTER TABLE "ReleaseSecret" ADD COLUMN "rotateEveryDays" INTEGER;
ALTER TABLE "ReleaseSecret" ADD COLUMN "lastReminderAt" TIMESTAMP(3);
ALTER TABLE "ReleaseSecret" ADD COLUMN "description" TEXT NOT NULL DEFAULT '';

CREATE TABLE "SecretVersion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL,
    "ciphertext" TEXT,
    "fingerprint" TEXT NOT NULL,
    "changeId" TEXT,
    "requestId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'set',
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),
    CONSTRAINT "SecretVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SecretVersion_scope_version_key" ON "SecretVersion"("organizationId", "name", "environmentId", "version");
CREATE INDEX "SecretVersion_org_name_idx" ON "SecretVersion"("organizationId", "name");

CREATE TABLE "SecretChangeRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL DEFAULT '',
    "action" TEXT NOT NULL,
    "pendingCiphertext" TEXT,
    "fingerprint" TEXT NOT NULL DEFAULT '',
    "rollbackToVersion" INTEGER,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "changeId" TEXT,
    "approvalRequestId" TEXT,
    "governedEnvironmentId" TEXT,
    "blockedReason" TEXT,
    "blockedDetail" TEXT,
    "appliedVersion" INTEGER,
    "requestedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "SecretChangeRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SecretChangeRequest_org_status_idx" ON "SecretChangeRequest"("organizationId", "status");
CREATE INDEX "SecretChangeRequest_org_name_idx" ON "SecretChangeRequest"("organizationId", "name");

CREATE TABLE "SecretUse" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "consumerKind" TEXT NOT NULL,
    "consumerKey" TEXT NOT NULL,
    "consumerId" TEXT NOT NULL,
    "consumerLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SecretUse_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SecretUse_org_name_idx" ON "SecretUse"("organizationId", "name", "createdAt");
CREATE INDEX "SecretUse_org_consumer_idx" ON "SecretUse"("organizationId", "consumerId");
