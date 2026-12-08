-- Live truth: which commit a watched service is actually serving, next to the commit V19 deployed.
CREATE TABLE "LiveTruthSource" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "versionUrl" TEXT NOT NULL,
    "headerName" TEXT,
    "lastReadAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LiveTruthSource_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LiveTruthSource_serviceId_key" ON "LiveTruthSource"("serviceId");
CREATE INDEX "LiveTruthSource_organizationId_idx" ON "LiveTruthSource"("organizationId");
CREATE INDEX "LiveTruthSource_lastReadAt_idx" ON "LiveTruthSource"("lastReadAt");

CREATE TABLE "LiveTruthReading" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "servedSha" TEXT,
    "failure" TEXT,
    "claimedExecutionId" TEXT,
    "claimedSha" TEXT,
    "verdict" TEXT NOT NULL,
    CONSTRAINT "LiveTruthReading_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LiveTruthReading_serviceId_at_idx" ON "LiveTruthReading"("serviceId", "at");
CREATE INDEX "LiveTruthReading_organizationId_at_idx" ON "LiveTruthReading"("organizationId", "at");
