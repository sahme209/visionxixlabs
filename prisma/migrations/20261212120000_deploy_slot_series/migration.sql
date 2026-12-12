-- Deploy calendar round 6: repeating slots (release trains). Every slot of one repeating booking
-- shares a series id, so the rest of the train can be cancelled together. Nullable, no backfill.
ALTER TABLE "DeploySlot" ADD COLUMN IF NOT EXISTS "seriesId" TEXT;
CREATE INDEX IF NOT EXISTS "DeploySlot_organizationId_seriesId_idx" ON "DeploySlot"("organizationId", "seriesId");
