-- CreateTable
CREATE TABLE "HostingVitalSample" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "path" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "device" TEXT NOT NULL,

    CONSTRAINT "HostingVitalSample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HostingVitalSample_organizationId_appId_environmentId_at_idx" ON "HostingVitalSample"("organizationId", "appId", "environmentId", "at");

-- CreateIndex
CREATE INDEX "HostingVitalSample_at_idx" ON "HostingVitalSample"("at");
