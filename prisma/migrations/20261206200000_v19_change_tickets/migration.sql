-- V19 change tickets and the change-calendar subscription feed.
CREATE TABLE "V19ChangeTicket" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "environmentId" TEXT NOT NULL,
    "environmentSlug" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "windowEnd" TIMESTAMP(3) NOT NULL,
    "repositoryFullName" TEXT,
    "commitSha" TEXT,
    "rollbackPlan" TEXT,
    "testPlan" TEXT,
    "risk" TEXT NOT NULL,
    "riskReasons" JSONB NOT NULL DEFAULT '[]',
    "requiredApprovals" INTEGER NOT NULL DEFAULT 1,
    "state" TEXT NOT NULL DEFAULT 'awaiting_approval',
    "requestedBy" TEXT NOT NULL,
    "approvals" JSONB NOT NULL DEFAULT '[]',
    "decidedBy" TEXT,
    "decisionNote" TEXT,
    "releaseRequestId" TEXT,
    "closure" JSONB,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "V19ChangeTicket_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "V19ChangeTicket_organizationId_number_key" ON "V19ChangeTicket"("organizationId", "number");
CREATE INDEX "V19ChangeTicket_organizationId_state_windowStart_idx" ON "V19ChangeTicket"("organizationId", "state", "windowStart");
CREATE INDEX "V19ChangeTicket_organizationId_environmentId_windowStart_idx" ON "V19ChangeTicket"("organizationId", "environmentId", "windowStart");

CREATE TABLE "ChangeCalendarFeed" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "ChangeCalendarFeed_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ChangeCalendarFeed_tokenHash_key" ON "ChangeCalendarFeed"("tokenHash");
CREATE INDEX "ChangeCalendarFeed_organizationId_idx" ON "ChangeCalendarFeed"("organizationId");
