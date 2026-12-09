-- CreateIndex
CREATE INDEX "DeploymentIncident_status_idx" ON "DeploymentIncident"("status");

-- CreateIndex
CREATE INDEX "BatchRun_status_finishedAt_idx" ON "BatchRun"("status", "finishedAt");

-- CreateIndex
CREATE INDEX "BatchRun_slaAlertedAt_idx" ON "BatchRun"("slaAlertedAt");

