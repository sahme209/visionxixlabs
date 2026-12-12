-- Two people to make an admin (round 45)
CREATE TABLE "WorkspaceAdminPromotion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromRole" TEXT NOT NULL,
    "toRole" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "note" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkspaceAdminPromotion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkspaceAdminPromotion_organizationId_status_idx" ON "WorkspaceAdminPromotion"("organizationId", "status");
-- At most one waiting request per member.
CREATE UNIQUE INDEX "WorkspaceAdminPromotion_one_pending" ON "WorkspaceAdminPromotion"("membershipId") WHERE "status" = 'pending';
