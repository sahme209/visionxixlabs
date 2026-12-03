-- Workspace names: the company name people see instead of an ID or an email domain.
CREATE TABLE "WorkspaceProfile" (
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkspaceProfile_pkey" PRIMARY KEY ("organizationId")
);
