-- Workspace idle limit (sign in again after N minutes without activity). The absolute limit becomes optional.
ALTER TABLE "WorkspaceSessionPolicy" ALTER COLUMN "maxSessionHours" DROP NOT NULL, ADD COLUMN "idleMinutes" INTEGER;

-- Audit seals signed with a key held outside the database (AUDIT_SIGNING_KEY).
ALTER TABLE "AuditSeal" ADD COLUMN "signature" TEXT, ADD COLUMN "signatureKeyId" TEXT;

-- SCIM groups pushed by the identity provider, optionally mapped to a workspace role by an owner.
CREATE TABLE "ScimGroup" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "externalId" TEXT,
    "displayName" TEXT NOT NULL,
    "memberIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mappedRole" TEXT,
    "mappedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ScimGroup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ScimGroup_organizationId_displayName_key" ON "ScimGroup"("organizationId", "displayName");
CREATE INDEX "ScimGroup_organizationId_idx" ON "ScimGroup"("organizationId");
