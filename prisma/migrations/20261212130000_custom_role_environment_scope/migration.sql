-- Custom roles limited to chosen environments. No row (or an empty list) means every environment.
CREATE TABLE "WorkspaceCustomRoleScope" (
    "roleId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceCustomRoleScope_pkey" PRIMARY KEY ("roleId")
);

CREATE INDEX "WorkspaceCustomRoleScope_organizationId_idx" ON "WorkspaceCustomRoleScope"("organizationId");
