-- V19 Code review collaboration: reactions and saved replies kept in V19.
CREATE TABLE IF NOT EXISTS "CodeReaction" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CodeReaction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CodeReaction_organizationId_repositoryId_subject_userId_emoji_key" ON "CodeReaction"("organizationId", "repositoryId", "subject", "userId", "emoji");
CREATE INDEX IF NOT EXISTS "CodeReaction_organizationId_repositoryId_subject_idx" ON "CodeReaction"("organizationId", "repositoryId", "subject");

CREATE TABLE IF NOT EXISTS "CodeSavedReply" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CodeSavedReply_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CodeSavedReply_organizationId_userId_idx" ON "CodeSavedReply"("organizationId", "userId");
