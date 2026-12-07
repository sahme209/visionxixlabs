-- Auditor Room (paid add-on). Additive: one new table, no change to existing rows.
CREATE TABLE "AuditorRoom" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "framework" TEXT NOT NULL,
    "periodFrom" TIMESTAMP(3) NOT NULL,
    "periodTo" TIMESTAMP(3) NOT NULL,
    "auditorLabel" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "lastViewedAt" TIMESTAMP(3),
    "lastPackDigest" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedBy" TEXT,
    "closedReason" TEXT,
    "closingDigest" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuditorRoom_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AuditorRoom_purchaseId_key" ON "AuditorRoom"("purchaseId");
CREATE INDEX "AuditorRoom_organizationId_createdAt_idx" ON "AuditorRoom"("organizationId", "createdAt");
