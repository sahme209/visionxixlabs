-- Harness and Octopus importers. Additive.
CREATE TABLE "PlatformImport" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "plan" JSONB NOT NULL,
    "qualifiesForGrace" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformImport_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PlatformImport_organizationId_createdAt_idx" ON "PlatformImport"("organizationId", "createdAt");
