-- V19 Hosting shared variables: one plain value kept once for the workspace and linked to many apps.
CREATE TABLE "HostingSharedVariable" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT '*',
    "appIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostingSharedVariable_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HostingSharedVariable_organizationId_key_scope_key" ON "HostingSharedVariable"("organizationId", "key", "scope");
CREATE INDEX "HostingSharedVariable_organizationId_idx" ON "HostingSharedVariable"("organizationId");
