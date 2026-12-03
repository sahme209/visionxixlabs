-- Built-in secrets store: encrypted, write-only values a running deployment reads.
CREATE TABLE "ReleaseSecret" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL DEFAULT '',
    "ciphertext" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "lastReadAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ReleaseSecret_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReleaseSecret_scope_key" ON "ReleaseSecret"("organizationId", "name", "environmentId");
CREATE INDEX "ReleaseSecret_org_idx" ON "ReleaseSecret"("organizationId");
