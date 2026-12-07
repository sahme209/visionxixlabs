-- CreateTable
CREATE TABLE "EngineJobRun" (
    "id" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "outcome" TEXT NOT NULL DEFAULT 'running',
    "httpStatus" INTEGER,
    "durationMs" INTEGER,
    "note" TEXT,

    CONSTRAINT "EngineJobRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EngineJobRun_job_startedAt_idx" ON "EngineJobRun"("job", "startedAt");

-- CreateIndex
CREATE INDEX "EngineJobRun_startedAt_idx" ON "EngineJobRun"("startedAt");

