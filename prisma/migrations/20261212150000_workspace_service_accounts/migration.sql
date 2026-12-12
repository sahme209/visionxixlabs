-- Service accounts that own API keys (lib/iam/serviceAccounts.ts).
CREATE TABLE "WorkspaceServiceAccount" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabledAt" TIMESTAMP(3),
    CONSTRAINT "WorkspaceServiceAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceServiceAccount_userId_key" ON "WorkspaceServiceAccount"("userId");
CREATE INDEX "WorkspaceServiceAccount_organizationId_disabledAt_idx" ON "WorkspaceServiceAccount"("organizationId", "disabledAt");
