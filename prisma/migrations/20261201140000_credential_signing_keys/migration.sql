-- CreateTable
CREATE TABLE "CredentialSigningKey" (
    "id" TEXT NOT NULL,
    "kid" TEXT NOT NULL,
    "privateKeyEnc" TEXT NOT NULL,
    "publicJwk" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CredentialSigningKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CredentialSigningKey_kid_key" ON "CredentialSigningKey"("kid");

-- CreateIndex
CREATE INDEX "CredentialSigningKey_status_idx" ON "CredentialSigningKey"("status");
