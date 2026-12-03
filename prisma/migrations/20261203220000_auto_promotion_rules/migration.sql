-- Automatic promotion: deploy the exact commit that succeeded in one environment to the next.
CREATE TABLE "AutoPromotionRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "fromEnvironmentId" TEXT NOT NULL,
    "toEnvironmentId" TEXT NOT NULL,
    "soakMinutes" INTEGER NOT NULL DEFAULT 0,
    "apiKeyId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastCheckedAt" TIMESTAMP(3),
    "lastFiredAt" TIMESTAMP(3),
    "lastOutcome" TEXT,
    "lastSourceExecutionId" TEXT,
    "lastCommitSha" TEXT,
    CONSTRAINT "AutoPromotionRule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AutoPromotionRule_target_key" ON "AutoPromotionRule"("organizationId", "repositoryFullName", "fromEnvironmentId", "toEnvironmentId");
CREATE INDEX "AutoPromotionRule_lastCheckedAt_idx" ON "AutoPromotionRule"("lastCheckedAt");
