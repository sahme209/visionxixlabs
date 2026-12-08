-- CreateIndex
CREATE INDEX "PipelineStageRun_status_startedAt_idx" ON "PipelineStageRun"("status", "startedAt");

-- CreateIndex
CREATE INDEX "ReleaseEmailDelivery_status_idx" ON "ReleaseEmailDelivery"("status", "createdAt");

-- CreateIndex
CREATE INDEX "BatchRun_status_slaDueAt_idx" ON "BatchRun"("status", "slaDueAt");

-- CreateIndex
CREATE INDEX "BatchTaskRun_status_leaseExpiresAt_idx" ON "BatchTaskRun"("status", "leaseExpiresAt");

