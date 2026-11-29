-- AlterTable
ALTER TABLE "Repository" ADD COLUMN "catalogLifecycle" TEXT,
ADD COLUMN "catalogOwner" TEXT,
ADD COLUMN "catalogSystem" TEXT,
ADD COLUMN "ownershipSyncedAt" TIMESTAMP(3);
