-- Rolling deploys across several V19 Runner servers (lib/runnerDeploy/rolloutKernel.ts).
-- A target names its servers in order and a rolling window; a deploy becomes one job per server.
ALTER TABLE "RunnerDeployTarget" ADD COLUMN "serverIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "RunnerDeployTarget" ADD COLUMN "rolloutWindow" TEXT;

ALTER TABLE "RunnerDeployJob" ADD COLUMN "batch" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "RunnerDeployJob" ADD COLUMN "queuedAt" TIMESTAMP(3);

-- One execution, one job per server (was: one job per execution).
DROP INDEX "RunnerDeployJob_executionId_key";
CREATE UNIQUE INDEX "RunnerDeployJob_executionId_serverId_key" ON "RunnerDeployJob"("executionId", "serverId");
