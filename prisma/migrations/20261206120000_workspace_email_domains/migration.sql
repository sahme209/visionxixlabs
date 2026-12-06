-- Allowed email domains for workspace invitations.
CREATE TABLE "WorkspaceEmailDomainPolicy" (
    "organizationId" TEXT NOT NULL,
    "domains" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkspaceEmailDomainPolicy_pkey" PRIMARY KEY ("organizationId")
);
