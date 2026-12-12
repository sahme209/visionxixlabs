-- What each V19 Watch metric comparison compared, kept with the result for the release evidence pack.
ALTER TABLE "WatchMetricResult" ADD COLUMN "checkName" TEXT,
ADD COLUMN "provider" TEXT,
ADD COLUMN "query" TEXT,
ADD COLUMN "direction" TEXT,
ADD COLUMN "currentFrom" TIMESTAMP(3),
ADD COLUMN "currentTo" TIMESTAMP(3),
ADD COLUMN "baselineFrom" TIMESTAMP(3),
ADD COLUMN "baselineTo" TIMESTAMP(3);
