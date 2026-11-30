-- Emergency bypass agreements live with deploy approvals; existing rows are deploy approvals.
ALTER TABLE "DeployApprovalRequest" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'deploy';

-- Tenants as first-class objects.
CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ring" INTEGER,
    "contactEmail" TEXT,
    "notes" TEXT,
    "createdBy" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Tenant_organizationId_slug_key" ON "Tenant"("organizationId", "slug");
CREATE INDEX "Tenant_organizationId_idx" ON "Tenant"("organizationId");
