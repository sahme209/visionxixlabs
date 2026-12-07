-- CreateIndex
CREATE INDEX "DeploymentExecution_status_createdAt_idx" ON "DeploymentExecution"("status", "createdAt");

-- CreateIndex
CREATE INDEX "DeployLaneClaim_state_idx" ON "DeployLaneClaim"("state");

