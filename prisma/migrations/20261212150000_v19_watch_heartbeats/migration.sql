-- CreateTable
CREATE TABLE "WatchHeartbeat" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "everyMinutes" INTEGER NOT NULL,
    "graceMinutes" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastOkAt" TIMESTAMP(3),
    "lastFailAt" TIMESTAMP(3),
    "lastPingAt" TIMESTAMP(3),
    "state" TEXT NOT NULL DEFAULT 'waiting',
    "downSince" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchHeartbeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WatchHeartbeatPing" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "heartbeatId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WatchHeartbeatPing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WatchHeartbeat_tokenHash_key" ON "WatchHeartbeat"("tokenHash");

-- CreateIndex
CREATE INDEX "WatchHeartbeat_organizationId_idx" ON "WatchHeartbeat"("organizationId");

-- CreateIndex
CREATE INDEX "WatchHeartbeat_serviceId_idx" ON "WatchHeartbeat"("serviceId");

-- CreateIndex
CREATE INDEX "WatchHeartbeatPing_heartbeatId_at_idx" ON "WatchHeartbeatPing"("heartbeatId", "at");

-- CreateIndex
CREATE INDEX "WatchHeartbeatPing_at_idx" ON "WatchHeartbeatPing"("at");

