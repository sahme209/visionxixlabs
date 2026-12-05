-- V19 Hosting: forward app logs to a customer endpoint.
ALTER TABLE "HostingApp" ADD COLUMN "logDrain" JSONB;
