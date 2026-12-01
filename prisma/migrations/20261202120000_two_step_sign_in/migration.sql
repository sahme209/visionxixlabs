-- Two-step sign-in (TOTP) for password accounts, and a workspace rule requiring it.
ALTER TABLE "User" ADD COLUMN "mfaTotpSecret" TEXT, ADD COLUMN "mfaEnabledAt" TIMESTAMP(3), ADD COLUMN "mfaLastStep" INTEGER, ADD COLUMN "mfaRecoveryHashes" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "WorkspaceSessionPolicy" ADD COLUMN "requireMfa" BOOLEAN NOT NULL DEFAULT false;
