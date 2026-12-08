-- Data security round 4: self-serve workspace deletion with a receipt.
CREATE TABLE "WorkspaceDeletion" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "workspaceName" TEXT,
    "requestedBy" TEXT NOT NULL,
    "requestedEmail" TEXT NOT NULL,
    "notifyEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "passes" INTEGER NOT NULL DEFAULT 0,
    "removed" JSONB,
    "failed" JSONB,
    "receipt" JSONB,
    "receiptDigest" TEXT,
    "receiptSignature" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkspaceDeletion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkspaceDeletion_workspaceId_status_idx" ON "WorkspaceDeletion"("workspaceId", "status");
CREATE INDEX "WorkspaceDeletion_status_scheduledFor_idx" ON "WorkspaceDeletion"("status", "scheduledFor");

-- Audit tables stay append-only, except inside a transaction that sets v19.audit_erase = 'on'
-- (SET LOCAL via set_config(..., true)): used only by audit retention and workspace deletion.
-- Before this, retention's own deletes were refused by this trigger.
CREATE OR REPLACE FUNCTION "v19_audit_append_only"() RETURNS trigger AS $$
BEGIN
  IF current_setting('v19.audit_erase', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'audit records are append-only (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
