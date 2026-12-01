-- Hourly request counts per service, for error-budget deployment gates (additive).
CREATE TABLE "SloSample" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "hourStart" TIMESTAMP(3) NOT NULL,
    "good" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SloSample_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SloSample_organizationId_environmentId_service_hourStart_key" ON "SloSample"("organizationId", "environmentId", "service", "hourStart");
CREATE INDEX "SloSample_organizationId_environmentId_hourStart_idx" ON "SloSample"("organizationId", "environmentId", "hourStart");
