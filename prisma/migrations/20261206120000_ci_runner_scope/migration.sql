-- V19 Runner: which commits a runner tests. "all" (default) or "newest_main" for a machine rented by the hour.
ALTER TABLE "HostingServer" ADD COLUMN "ciScope" TEXT NOT NULL DEFAULT 'all';
