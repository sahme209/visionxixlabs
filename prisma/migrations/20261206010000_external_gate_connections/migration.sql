-- GitLab deploy gating: the approver bot user's token per workspace and GitLab address.
CREATE TABLE "ExternalGateConnection" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "tokenEncrypted" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExternalGateConnection_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExternalGateConnection_organizationId_provider_baseUrl_key" ON "ExternalGateConnection"("organizationId", "provider", "baseUrl");
