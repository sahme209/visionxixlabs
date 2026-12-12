-- V19 Batch last phase: a server per task, values passed between tasks, run settings.
ALTER TABLE "BatchRun" ADD COLUMN "params" JSONB;
ALTER TABLE "BatchTaskRun" ADD COLUMN "targetServerId" TEXT;
ALTER TABLE "BatchTaskRun" ADD COLUMN "outputs" JSONB;
CREATE INDEX "BatchTaskRun_targetServerId_status_idx" ON "BatchTaskRun"("targetServerId", "status");
