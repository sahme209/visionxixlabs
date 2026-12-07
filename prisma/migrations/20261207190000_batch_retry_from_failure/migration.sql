-- V19 Batch: retry from failure (re-run only the tasks of a finished run that did not succeed).
ALTER TABLE "BatchRun" ADD COLUMN "retryOfRunId" TEXT;
ALTER TABLE "BatchRun" ADD COLUMN "retryForDate" TIMESTAMP(3);
CREATE UNIQUE INDEX "BatchRun_retryOfRunId_key" ON "BatchRun"("retryOfRunId");
