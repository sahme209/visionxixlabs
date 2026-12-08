-- Data security round 6: "Delete my account" reuses WorkspaceDeletion for the personal workspace.
ALTER TABLE "WorkspaceDeletion" ADD COLUMN "accountUserId" TEXT;
CREATE INDEX "WorkspaceDeletion_accountUserId_status_idx" ON "WorkspaceDeletion"("accountUserId", "status");
