-- Bring your own key: one encrypted provider key per workspace and provider. Additive.
CREATE TABLE "WorkspaceProviderKey" (
    "organizationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "encryptedKey" TEXT NOT NULL,
    "lastFour" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceProviderKey_pkey" PRIMARY KEY ("organizationId","provider")
);
