-- Error budget resets: a service's budget counts only samples from resetAt on.
CREATE TABLE "SloBudgetReset" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "apiKeyId" TEXT,
    "userId" TEXT,
    CONSTRAINT "SloBudgetReset_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SloBudgetReset_organizationId_environmentId_resetAt_idx" ON "SloBudgetReset"("organizationId", "environmentId", "resetAt");
