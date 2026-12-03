-- V19 Hosting: rented cloud servers, per-environment hosting targets, and rollouts the agents apply.
CREATE TABLE "HostingServer" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "enrollmentTokenHash" TEXT,
    "enrollmentExpiresAt" TIMESTAMP(3),
    "credentialHash" TEXT,
    "facts" JSONB,
    "lastSeenAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostingServer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "HostingTarget" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "imageRepository" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "healthPath" TEXT NOT NULL,
    "domains" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostingTarget_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "HostingRollout" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "executionId" TEXT NOT NULL,
    "image" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "healthPath" TEXT NOT NULL,
    "domains" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "config" JSONB,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "logTail" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostingRollout_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HostingServer_enrollmentTokenHash_key" ON "HostingServer"("enrollmentTokenHash");
CREATE UNIQUE INDEX "HostingServer_credentialHash_key" ON "HostingServer"("credentialHash");
CREATE UNIQUE INDEX "HostingServer_organizationId_name_key" ON "HostingServer"("organizationId", "name");
CREATE INDEX "HostingServer_organizationId_idx" ON "HostingServer"("organizationId");
CREATE UNIQUE INDEX "HostingTarget_environmentId_repositoryFullName_key" ON "HostingTarget"("environmentId", "repositoryFullName");
CREATE UNIQUE INDEX "HostingTarget_serverId_slot_key" ON "HostingTarget"("serverId", "slot");
CREATE INDEX "HostingTarget_organizationId_idx" ON "HostingTarget"("organizationId");
CREATE UNIQUE INDEX "HostingRollout_executionId_key" ON "HostingRollout"("executionId");
CREATE INDEX "HostingRollout_serverId_slot_createdAt_idx" ON "HostingRollout"("serverId", "slot", "createdAt");
CREATE INDEX "HostingRollout_organizationId_targetId_createdAt_idx" ON "HostingRollout"("organizationId", "targetId", "createdAt");
