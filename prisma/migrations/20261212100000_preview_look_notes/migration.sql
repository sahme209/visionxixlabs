-- Preview window: a person can say in a few words what they checked during their own look.
-- Additive; existing looks keep both columns empty.
ALTER TABLE "PreviewVisit" ADD COLUMN "note" TEXT;
ALTER TABLE "PreviewVisit" ADD COLUMN "noteAt" TIMESTAMP(3);
