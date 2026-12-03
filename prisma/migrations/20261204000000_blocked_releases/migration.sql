-- Blocked releases: a commit that must not be deployed to any environment.
CREATE TABLE "BlockedRelease" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "blockedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unblockedAt" TIMESTAMP(3),
    "unblockedByUserId" TEXT,
    CONSTRAINT "BlockedRelease_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BlockedRelease_commit_key" ON "BlockedRelease"("organizationId", "repositoryFullName", "commitSha");
