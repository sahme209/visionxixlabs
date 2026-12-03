-- Feed triggers: deploy when a new CI-built image version arrives in an image feed.
CREATE TABLE "FeedDeployTrigger" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "feedId" TEXT NOT NULL,
    "tagPattern" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastCheckedAt" TIMESTAMP(3),
    "lastFiredAt" TIMESTAMP(3),
    "lastOutcome" TEXT,
    "lastDigest" TEXT,
    "lastTag" TEXT,
    CONSTRAINT "FeedDeployTrigger_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FeedDeployTrigger_target_key" ON "FeedDeployTrigger"("organizationId", "feedId", "environmentId");
CREATE INDEX "FeedDeployTrigger_lastCheckedAt_idx" ON "FeedDeployTrigger"("lastCheckedAt");
