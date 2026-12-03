-- Native progressive delivery: append-only decisions and manual controls per deployment.
CREATE TABLE "DeploymentRolloutEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "executionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "weight" INTEGER NOT NULL,
    "stepIndex" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "metrics" JSONB,
    "actorUserId" TEXT,
    "apiKeyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeploymentRolloutEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DeploymentRolloutEvent_execution_idx" ON "DeploymentRolloutEvent"("organizationId", "executionId", "createdAt");
