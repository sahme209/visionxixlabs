-- V19 Runner keeps every attempt on a commit, so a rerun no longer erases why the tests failed.
ALTER TABLE "CiJob" ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "CiJob" ADD COLUMN "attempts" JSONB;
