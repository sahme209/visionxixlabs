-- DORA lead time: commit timestamp of the exact deployed commit (nullable, additive).
ALTER TABLE "DeploymentExecution" ADD COLUMN "sourceCommittedAt" TIMESTAMP(3);
