-- Preview window: the workspace setting (on/off, extra hosts) and the visits recorded as evidence.
CREATE TABLE "WorkspacePreviewPolicy" (
    "organizationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "addedHosts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkspacePreviewPolicy_pkey" PRIMARY KEY ("organizationId")
);

CREATE TABLE "PreviewVisit" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "actor" TEXT NOT NULL DEFAULT 'person',
    "agentRunId" TEXT,
    "host" TEXT NOT NULL,
    "approvalId" TEXT,
    "environmentId" TEXT,
    "repositoryFullName" TEXT,
    "commitSha" TEXT,
    "liveCommitSha" TEXT,
    "buildMatch" TEXT NOT NULL DEFAULT 'unknown',
    "buildChanged" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,
    "seconds" INTEGER NOT NULL,
    "pages" JSONB NOT NULL DEFAULT '[]',
    "refused" JSONB NOT NULL DEFAULT '[]',
    "probe" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PreviewVisit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PreviewVisit_organizationId_createdAt_idx" ON "PreviewVisit"("organizationId", "createdAt");
CREATE INDEX "PreviewVisit_organizationId_approvalId_idx" ON "PreviewVisit"("organizationId", "approvalId");
CREATE INDEX "PreviewVisit_commit_idx" ON "PreviewVisit"("organizationId", "repositoryFullName", "commitSha");
