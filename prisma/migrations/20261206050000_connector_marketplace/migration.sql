-- Connector marketplace: sign-in for hosted MCP servers and per-connector admin policy.
ALTER TABLE "WorkspaceMcpServer" ADD COLUMN "catalogId" TEXT;
ALTER TABLE "WorkspaceMcpServer" ADD COLUMN "authKind" TEXT NOT NULL DEFAULT 'none';
ALTER TABLE "WorkspaceMcpServer" ADD COLUMN "credentialCiphertext" TEXT;
ALTER TABLE "WorkspaceMcpServer" ADD COLUMN "credentialSetAt" TIMESTAMP(3);
ALTER TABLE "WorkspaceMcpServer" ADD COLUMN "oauthStateHash" TEXT;
ALTER TABLE "WorkspaceMcpServer" ADD COLUMN "readOnlyTools" TEXT[] DEFAULT ARRAY[]::TEXT[];
CREATE UNIQUE INDEX "WorkspaceMcpServer_oauthStateHash_key" ON "WorkspaceMcpServer"("oauthStateHash");

CREATE TABLE "WorkspaceConnectorPolicy" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "connectorKey" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'reads',
    "requestedByUserId" TEXT,
    "requestedAt" TIMESTAMP(3),
    "requestNote" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkspaceConnectorPolicy_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceConnectorPolicy_organizationId_connectorKey_key" ON "WorkspaceConnectorPolicy"("organizationId", "connectorKey");
CREATE INDEX "WorkspaceConnectorPolicy_organizationId_idx" ON "WorkspaceConnectorPolicy"("organizationId");
