-- One-off commands for V19 Hosting apps.
ALTER TABLE "HostingJobRun" ADD COLUMN IF NOT EXISTS "command" TEXT;
