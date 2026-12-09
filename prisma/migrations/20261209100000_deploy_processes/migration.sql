-- CreateTable
CREATE TABLE "DeployProcess" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "repositoryFullName" TEXT,
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "createdByUserId" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeployProcess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeployProcessVersion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "processId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "digest" TEXT NOT NULL,
    "note" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "changeRequestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeployProcessVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeployProcessChange" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "processId" TEXT NOT NULL,
    "baseVersion" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "digest" TEXT NOT NULL,
    "note" TEXT,
    "requestedBy" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'awaiting_approval',
    "environmentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "changeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "approvalRequestIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "concerns" JSONB,
    "blockedReason" TEXT,
    "blockedDetail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "DeployProcessChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeployStepTemplate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeployStepTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DeployProcess_organizationId_idx" ON "DeployProcess"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "DeployProcess_organizationId_slug_key" ON "DeployProcess"("organizationId", "slug");

-- CreateIndex
CREATE INDEX "DeployProcessVersion_organizationId_idx" ON "DeployProcessVersion"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "DeployProcessVersion_processId_version_key" ON "DeployProcessVersion"("processId", "version");

-- CreateIndex
CREATE INDEX "DeployProcessChange_organizationId_processId_idx" ON "DeployProcessChange"("organizationId", "processId");

-- CreateIndex
CREATE INDEX "DeployProcessChange_status_idx" ON "DeployProcessChange"("status");

-- CreateIndex
CREATE INDEX "DeployStepTemplate_organizationId_idx" ON "DeployStepTemplate"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "DeployStepTemplate_organizationId_templateId_version_key" ON "DeployStepTemplate"("organizationId", "templateId", "version");
