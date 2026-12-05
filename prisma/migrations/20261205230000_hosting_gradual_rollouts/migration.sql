-- V19 Hosting: gradual rollouts (canary releases by traffic share) with automatic rollback.
ALTER TABLE "HostingTarget" ADD COLUMN "canarySteps" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "HostingTarget" ADD COLUMN "canaryStepMinutes" INTEGER;
ALTER TABLE "HostingTarget" ADD COLUMN "canaryAutoRollback" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "HostingRollout" ADD COLUMN "canarySteps" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "HostingRollout" ADD COLUMN "canaryStepMinutes" INTEGER;
ALTER TABLE "HostingRollout" ADD COLUMN "canaryAutoRollback" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "HostingRollout" ADD COLUMN "canaryState" TEXT;
ALTER TABLE "HostingRollout" ADD COLUMN "canaryStep" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "HostingRollout" ADD COLUMN "canaryStepAt" TIMESTAMP(3);
ALTER TABLE "HostingRollout" ADD COLUMN "canaryStats" JSONB;
ALTER TABLE "HostingRollout" ADD COLUMN "canaryEndedAt" TIMESTAMP(3);
ALTER TABLE "HostingRollout" ADD COLUMN "canaryEndedByUserId" TEXT;
