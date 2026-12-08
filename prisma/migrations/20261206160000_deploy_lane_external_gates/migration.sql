-- Deploy lanes for outside pipelines (Azure DevOps, GitLab, Harness, Octopus Deploy): a lane claim can
-- belong to an external deploy gate. Additive only.
ALTER TABLE "DeployLaneClaim" ADD COLUMN "externalGateId" TEXT;
ALTER TABLE "DeployLaneClaim" ADD COLUMN "provider" TEXT;
CREATE INDEX "DeployLaneClaim_externalGateId_idx" ON "DeployLaneClaim"("externalGateId");
