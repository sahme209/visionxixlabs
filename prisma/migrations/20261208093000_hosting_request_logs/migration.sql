-- Request logs for hosted apps: errors, slow requests and a sample of the rest (kept 3 days).
CREATE TABLE "HostingRequestSample" (
    "id" BIGSERIAL NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "ms" INTEGER,
    "bytes" INTEGER NOT NULL DEFAULT 0,
    "kind" TEXT NOT NULL,

    CONSTRAINT "HostingRequestSample_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "HostingRequestSample_organizationId_slot_at_idx" ON "HostingRequestSample"("organizationId", "slot", "at");
CREATE INDEX "HostingRequestSample_serverId_at_idx" ON "HostingRequestSample"("serverId", "at");
CREATE INDEX "HostingRequestSample_at_idx" ON "HostingRequestSample"("at");
