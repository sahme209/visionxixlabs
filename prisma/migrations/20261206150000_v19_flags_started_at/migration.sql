-- V19 Flags: when the first rollout step applied, so V19 Watch can judge the flag on data from then on.
ALTER TABLE "V19FlagFlip" ADD COLUMN "startedAt" TIMESTAMP(3);
