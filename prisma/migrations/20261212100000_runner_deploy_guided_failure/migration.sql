-- Guided failure for V19 Runner deploys: a target can pause on a failed server and ask a person.
ALTER TABLE "RunnerDeployTarget" ADD COLUMN "onFailure" TEXT;
ALTER TABLE "RunnerDeployJob" ADD COLUMN "onFailure" TEXT;
ALTER TABLE "RunnerDeployJob" ADD COLUMN "decision" TEXT;
ALTER TABLE "RunnerDeployJob" ADD COLUMN "decidedByUserId" TEXT;
ALTER TABLE "RunnerDeployJob" ADD COLUMN "decidedAt" TIMESTAMP(3);
ALTER TABLE "RunnerDeployJob" ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "RunnerDeployJob" ADD COLUMN "attempts" JSONB;
