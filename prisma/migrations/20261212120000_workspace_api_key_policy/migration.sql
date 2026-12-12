-- A workspace's own API key policy: shorter key lifetimes and IP ranges required on live keys.
CREATE TABLE "WorkspaceApiKeyPolicy" (
    "organizationId" TEXT NOT NULL,
    "maxDays" INTEGER,
    "requireCidrsLive" BOOLEAN NOT NULL DEFAULT false,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceApiKeyPolicy_pkey" PRIMARY KEY ("organizationId")
);
