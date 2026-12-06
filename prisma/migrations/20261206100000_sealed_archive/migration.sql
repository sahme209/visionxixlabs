-- Sealed 7-year archive (paid add-on). Additive: one new table, no change to existing rows.
CREATE TABLE "SealedArchiveObject" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "sealHash" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "bundleSha256" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "eventCount" INTEGER NOT NULL,
    "recordCount" INTEGER NOT NULL,
    "retainUntil" TIMESTAMP(3) NOT NULL,
    "versionId" TEXT,
    "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SealedArchiveObject_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SealedArchiveObject_organizationId_sequence_key" ON "SealedArchiveObject"("organizationId", "sequence");
CREATE INDEX "SealedArchiveObject_organizationId_archivedAt_idx" ON "SealedArchiveObject"("organizationId", "archivedAt");
