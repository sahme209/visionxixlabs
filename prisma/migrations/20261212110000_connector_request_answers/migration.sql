-- Admins decline a member's connector request with a note (Apps & Skills → Connectors).
ALTER TABLE "WorkspaceConnectorPolicy" ADD COLUMN IF NOT EXISTS "requestDeclinedAt" TIMESTAMP(3);
ALTER TABLE "WorkspaceConnectorPolicy" ADD COLUMN IF NOT EXISTS "requestDeclineNote" TEXT;
