-- V19 Hosting runtime logs: what each app's live version printed, kept 3 days.
CREATE TABLE "HostingRuntimeLog" (
    "id" BIGSERIAL NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "rolloutId" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "level" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "copy" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "HostingRuntimeLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "HostingRuntimeLog_organizationId_slot_at_idx" ON "HostingRuntimeLog"("organizationId", "slot", "at");
CREATE INDEX "HostingRuntimeLog_serverId_at_idx" ON "HostingRuntimeLog"("serverId", "at");
CREATE INDEX "HostingRuntimeLog_at_idx" ON "HostingRuntimeLog"("at");
