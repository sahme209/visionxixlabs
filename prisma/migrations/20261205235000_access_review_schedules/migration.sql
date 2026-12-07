-- Recurring access reviews: one schedule per workspace, scheduled campaigns and one overdue reminder.
ALTER TABLE "AccessReviewCampaign" ADD COLUMN "scheduleId" TEXT;
ALTER TABLE "AccessReviewCampaign" ADD COLUMN "remindedAt" TIMESTAMP(3);
CREATE INDEX "AccessReviewCampaign_status_dueAt_idx" ON "AccessReviewCampaign"("status", "dueAt");

CREATE TABLE "AccessReviewSchedule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "cadence" TEXT NOT NULL,
    "dueDays" INTEGER NOT NULL DEFAULT 14,
    "unusedDays" INTEGER NOT NULL DEFAULT 90,
    "nextRunAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastCampaignId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "updatedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AccessReviewSchedule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccessReviewSchedule_organizationId_key" ON "AccessReviewSchedule"("organizationId");
CREATE INDEX "AccessReviewSchedule_enabled_nextRunAt_idx" ON "AccessReviewSchedule"("enabled", "nextRunAt");
