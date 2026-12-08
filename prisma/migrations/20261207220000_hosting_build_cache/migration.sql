-- V19 Hosting build cache: per-build statistics and an app-wide "Clear build cache" generation.
ALTER TABLE "HostingApp" ADD COLUMN IF NOT EXISTS "buildCacheGeneration" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "HostingRollout" ADD COLUMN IF NOT EXISTS "buildStats" JSONB;
