-- Workspace session length policy (require signing in again after N hours).
CREATE TABLE "WorkspaceSessionPolicy" (
    "organizationId" TEXT NOT NULL,
    "maxSessionHours" INTEGER NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceSessionPolicy_pkey" PRIMARY KEY ("organizationId")
);
