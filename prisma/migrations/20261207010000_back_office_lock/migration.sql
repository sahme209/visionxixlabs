-- Back office lock (lib/backOffice): owner passkeys and one-time challenges. Additive.
CREATE TABLE "BackOfficePasskey" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "algorithm" INTEGER NOT NULL,
    "signCount" INTEGER NOT NULL DEFAULT 0,
    "label" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "BackOfficePasskey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BackOfficePasskey_credentialId_key" ON "BackOfficePasskey"("credentialId");
CREATE INDEX "BackOfficePasskey_email_idx" ON "BackOfficePasskey"("email");

CREATE TABLE "BackOfficeChallenge" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "valueHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BackOfficeChallenge_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BackOfficeChallenge_email_kind_idx" ON "BackOfficeChallenge"("email", "kind");
CREATE INDEX "BackOfficeChallenge_expiresAt_idx" ON "BackOfficeChallenge"("expiresAt");
