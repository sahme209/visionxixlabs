-- V19 Watch deeper checks: request headers (sealed), response-time limit, text that must not appear, a JSON value, certificate days left.
CREATE TABLE "WatchCheckRule" (
    "checkId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "headersSealed" TEXT,
    "headerNames" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "maxLatencyMs" INTEGER,
    "mustNotContain" TEXT,
    "jsonPath" TEXT,
    "jsonExpect" TEXT,
    "certMinDays" INTEGER,
    "certExpiresAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchCheckRule_pkey" PRIMARY KEY ("checkId")
);

CREATE INDEX "WatchCheckRule_organizationId_idx" ON "WatchCheckRule"("organizationId");
