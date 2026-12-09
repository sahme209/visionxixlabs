-- V19 Batch: flows that run after other flows (the upstream run that started a run).
ALTER TABLE "BatchRun" ADD COLUMN "triggeredByRunId" TEXT;
