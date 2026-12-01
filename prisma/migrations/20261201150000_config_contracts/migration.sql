-- Config contracts: what a change target's content must look like.
ALTER TABLE "GovernedChange" ADD COLUMN "contentBytes" INTEGER;
ALTER TABLE "GovernedChange" ADD COLUMN "contentEntries" INTEGER;

CREATE TABLE "ConfigContract" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "maxBytes" INTEGER,
    "maxEntries" INTEGER,
    "fieldCount" INTEGER,
    "fieldDelimiter" TEXT NOT NULL DEFAULT ',',
    "requiredKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "maxGrowthPercent" INTEGER,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfigContract_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConfigContract_organizationId_target_key" ON "ConfigContract"("organizationId", "target");
