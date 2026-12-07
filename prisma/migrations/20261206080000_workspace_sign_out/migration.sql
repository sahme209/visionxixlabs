-- Admin sign-out: sessions started before notBefore are ended in the workspace.
CREATE TABLE "WorkspaceSignOut" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "notBefore" TIMESTAMP(3) NOT NULL,
    "exemptUserId" TEXT,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceSignOut_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkspaceSignOut_organizationId_userId_key" ON "WorkspaceSignOut"("organizationId", "userId");
