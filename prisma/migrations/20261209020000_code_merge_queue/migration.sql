-- V19 Code merge queue: pull requests tested together with the ones ahead of them and merged in order.
CREATE TABLE IF NOT EXISTS "CodeMergeQueueEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "baseRef" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "headSha" TEXT NOT NULL,
    "style" TEXT NOT NULL,
    "deleteBranch" BOOLEAN NOT NULL DEFAULT false,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "testBranch" TEXT,
    "testSha" TEXT,
    "testedOnEntryId" TEXT,
    "testedOnTree" TEXT,
    "testStartedAt" TIMESTAMP(3),
    "reason" TEXT,
    "reasonContexts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "queuedByUserId" TEXT NOT NULL,
    "queuedByName" TEXT NOT NULL,
    "mergedSha" TEXT,
    "mergeAttempts" INTEGER NOT NULL DEFAULT 0,
    "enqueuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CodeMergeQueueEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CodeMergeQueueEntry_organizationId_repositoryId_state_idx" ON "CodeMergeQueueEntry"("organizationId", "repositoryId", "state");
CREATE INDEX IF NOT EXISTS "CodeMergeQueueEntry_state_updatedAt_idx" ON "CodeMergeQueueEntry"("state", "updatedAt");
-- One active entry per pull request.
CREATE UNIQUE INDEX IF NOT EXISTS "CodeMergeQueueEntry_active_pull_key" ON "CodeMergeQueueEntry"("repositoryId", "number") WHERE "state" IN ('queued', 'testing', 'passed');
