-- Reach: what a change touched, recorded with each approval decision (lib/reach). Additive.
CREATE TABLE "ApprovalReach" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "subjectKind" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "seenDigest" TEXT,
    "seen" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApprovalReach_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApprovalReach_organizationId_subjectKind_subjectId_idx" ON "ApprovalReach"("organizationId", "subjectKind", "subjectId");
CREATE INDEX "ApprovalReach_organizationId_createdAt_idx" ON "ApprovalReach"("organizationId", "createdAt");
