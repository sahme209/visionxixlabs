-- Just-in-time privileged access and access review campaigns.
CREATE TABLE IF NOT EXISTS "PrivilegedAccessGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "ticket" TEXT,
    "durationMinutes" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "breakGlass" BOOLEAN NOT NULL DEFAULT false,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "activatedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endedByUserId" TEXT,
    "endReason" TEXT,
    "reviewedByUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    CONSTRAINT "PrivilegedAccessGrant_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PrivilegedAccessGrant_organizationId_userId_status_idx" ON "PrivilegedAccessGrant"("organizationId", "userId", "status");
CREATE INDEX IF NOT EXISTS "PrivilegedAccessGrant_organizationId_status_idx" ON "PrivilegedAccessGrant"("organizationId", "status");
CREATE INDEX IF NOT EXISTS "PrivilegedAccessGrant_organizationId_requestedAt_idx" ON "PrivilegedAccessGrant"("organizationId", "requestedAt");

CREATE TABLE IF NOT EXISTS "PrivilegedAccessPolicy" (
    "organizationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "maxMinutes" INTEGER NOT NULL DEFAULT 240,
    "allowedRoles" TEXT[] DEFAULT ARRAY['operator', 'security_reviewer', 'finance_viewer']::TEXT[],
    "breakGlass" BOOLEAN NOT NULL DEFAULT false,
    "requireTicket" BOOLEAN NOT NULL DEFAULT false,
    "updatedByUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PrivilegedAccessPolicy_pkey" PRIMARY KEY ("organizationId")
);

CREATE TABLE IF NOT EXISTS "AccessReviewCampaign" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "dueAt" TIMESTAMP(3),
    "unusedDays" INTEGER NOT NULL DEFAULT 90,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "completedByUserId" TEXT,
    "digest" TEXT,
    "signature" TEXT,
    "signingKeyId" TEXT,
    CONSTRAINT "AccessReviewCampaign_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "AccessReviewCampaign_organizationId_status_idx" ON "AccessReviewCampaign"("organizationId", "status");
CREATE INDEX IF NOT EXISTS "AccessReviewCampaign_organizationId_createdAt_idx" ON "AccessReviewCampaign"("organizationId", "createdAt");

CREATE TABLE IF NOT EXISTS "AccessReviewItem" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userLabel" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "customRoleId" TEXT,
    "grantedAt" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3),
    "recommendation" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "decision" TEXT NOT NULL DEFAULT 'pending',
    "newRole" TEXT,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "note" TEXT,
    "appliedAt" TIMESTAMP(3),
    "applyResult" TEXT,
    CONSTRAINT "AccessReviewItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AccessReviewItem_campaignId_userId_key" ON "AccessReviewItem"("campaignId", "userId");
CREATE INDEX IF NOT EXISTS "AccessReviewItem_campaignId_decision_idx" ON "AccessReviewItem"("campaignId", "decision");
CREATE INDEX IF NOT EXISTS "AccessReviewItem_organizationId_idx" ON "AccessReviewItem"("organizationId");
