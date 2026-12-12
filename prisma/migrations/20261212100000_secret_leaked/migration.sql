-- V19 Secrets: a person can mark a secret's value as leaked. Versions up to leakedVersion are then treated as
-- exposed: they can't be restored, and every workload still running one is listed until it moves on.
ALTER TABLE "ReleaseSecret" ADD COLUMN IF NOT EXISTS "leakedVersion" INTEGER;
ALTER TABLE "ReleaseSecret" ADD COLUMN IF NOT EXISTS "leakedAt" TIMESTAMP(3);
ALTER TABLE "ReleaseSecret" ADD COLUMN IF NOT EXISTS "leakedByUserId" TEXT;
ALTER TABLE "ReleaseSecret" ADD COLUMN IF NOT EXISTS "leakedNote" TEXT NOT NULL DEFAULT '';
