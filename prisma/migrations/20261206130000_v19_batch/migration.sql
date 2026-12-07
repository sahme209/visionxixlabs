-- V19 Batch (docs/product/v19-batch.md). Additive: four new tables, no change to existing rows.
-- CreateTable
CREATE TABLE "BatchFlow" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 0,
    "definition" JSONB,
    "definitionDigest" TEXT,
    "approvedChangeId" TEXT,
    "serverId" TEXT,
    "environmentId" TEXT,
    "nextRunAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BatchFlow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchFlowChange" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "baseVersion" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "definitionDigest" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requestedByUserId" TEXT NOT NULL,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "selfApproved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BatchFlowChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "definitionDigest" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "logicalDate" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "requestedByUserId" TEXT,
    "slaDueAt" TIMESTAMP(3),
    "slaMissed" BOOLEAN NOT NULL DEFAULT false,
    "slaAlertedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "evidenceDigest" TEXT,
    "evidence" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BatchRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchTaskRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "taskName" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "notBefore" TIMESTAMP(3),
    "serverId" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
    "exitCode" INTEGER,
    "logTail" TEXT,
    "attempts" JSONB NOT NULL DEFAULT '[]',
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BatchTaskRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BatchFlow_status_nextRunAt_idx" ON "BatchFlow"("status", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "BatchFlow_organizationId_name_key" ON "BatchFlow"("organizationId", "name");

-- CreateIndex
CREATE INDEX "BatchFlowChange_organizationId_status_idx" ON "BatchFlowChange"("organizationId", "status");

-- CreateIndex
CREATE INDEX "BatchFlowChange_flowId_createdAt_idx" ON "BatchFlowChange"("flowId", "createdAt");

-- CreateIndex
CREATE INDEX "BatchRun_organizationId_createdAt_idx" ON "BatchRun"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "BatchRun_flowId_status_idx" ON "BatchRun"("flowId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "BatchRun_flowId_trigger_logicalDate_key" ON "BatchRun"("flowId", "trigger", "logicalDate");

-- CreateIndex
CREATE INDEX "BatchTaskRun_organizationId_status_notBefore_idx" ON "BatchTaskRun"("organizationId", "status", "notBefore");

-- CreateIndex
CREATE INDEX "BatchTaskRun_serverId_status_idx" ON "BatchTaskRun"("serverId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "BatchTaskRun_runId_taskName_key" ON "BatchTaskRun"("runId", "taskName");
