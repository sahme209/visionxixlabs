-- Daily traffic totals per hosting slot, for the Usage tab (kept 400 days).
CREATE TABLE "HostingUsageDay" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "appId" TEXT,
    "slot" TEXT NOT NULL,
    "day" TIMESTAMP(3) NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "bytesOut" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status4xx" INTEGER NOT NULL DEFAULT 0,
    "status5xx" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostingUsageDay_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HostingUsageDay_organizationId_slot_day_key" ON "HostingUsageDay"("organizationId", "slot", "day");
CREATE INDEX "HostingUsageDay_organizationId_appId_day_idx" ON "HostingUsageDay"("organizationId", "appId", "day");
CREATE INDEX "HostingUsageDay_day_idx" ON "HostingUsageDay"("day");
