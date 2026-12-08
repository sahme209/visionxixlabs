-- Deploy calendar: booked deploy slots, personal calendar subscription links, workspace calendar rules.
CREATE TABLE "DeploySlot" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "repositoryFullName" TEXT,
    "ref" TEXT,
    "note" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "bookedByUserId" TEXT,
    "bookedByLabel" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'booked',
    "cancelledAt" TIMESTAMP(3),
    "cancelledByUserId" TEXT,
    "cancelledByLabel" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DeploySlot_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DeploySlot_organizationId_startsAt_idx" ON "DeploySlot"("organizationId", "startsAt");
CREATE INDEX "DeploySlot_organizationId_environmentId_startsAt_idx" ON "DeploySlot"("organizationId", "environmentId", "startsAt");

CREATE TABLE "DeployCalendarFeed" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastReadAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,
    CONSTRAINT "DeployCalendarFeed_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeployCalendarFeed_tokenHash_key" ON "DeployCalendarFeed"("tokenHash");
CREATE INDEX "DeployCalendarFeed_organizationId_userId_idx" ON "DeployCalendarFeed"("organizationId", "userId");

CREATE TABLE "DeployCalendarPolicy" (
    "organizationId" TEXT NOT NULL,
    "feeds" TEXT NOT NULL DEFAULT 'on',
    "feedDetail" TEXT NOT NULL DEFAULT 'full',
    "overlap" TEXT NOT NULL DEFAULT 'warn',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByUserId" TEXT,
    CONSTRAINT "DeployCalendarPolicy_pkey" PRIMARY KEY ("organizationId")
);
