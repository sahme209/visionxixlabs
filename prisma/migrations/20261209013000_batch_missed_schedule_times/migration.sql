-- V19 Batch round 4: catch up or record schedule times missed during an outage or a pause.
ALTER TABLE "BatchFlow" ADD COLUMN "pausedAt" TIMESTAMP(3);
ALTER TABLE "BatchFlow" ADD COLUMN "missedFrom" TIMESTAMP(3);
ALTER TABLE "BatchFlow" ADD COLUMN "missedTo" TIMESTAMP(3);
ALTER TABLE "BatchFlow" ADD COLUMN "missedCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BatchFlow" ADD COLUMN "missedAtLeast" BOOLEAN NOT NULL DEFAULT false;
