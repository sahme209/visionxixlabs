-- V19 Hosting autoscaling (round BH): per-environment settings and when V19 last changed the number of copies.
ALTER TABLE "HostingTarget" ADD COLUMN IF NOT EXISTS "autoscale" JSONB;
ALTER TABLE "HostingTarget" ADD COLUMN IF NOT EXISTS "autoscaledAt" TIMESTAMP(3);
