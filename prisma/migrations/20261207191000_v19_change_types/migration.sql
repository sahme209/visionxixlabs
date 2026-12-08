-- V19 change tickets round 3: normal, standard (pre-approved) and emergency changes.
ALTER TABLE "V19ChangeTicket" ADD COLUMN "changeType" TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE "V19ChangeTicket" ADD COLUMN "emergencyReason" TEXT;
ALTER TABLE "V19ChangeTicket" ADD COLUMN "standardChangeId" TEXT;
ALTER TABLE "V19ChangeTicket" ADD COLUMN "review" JSONB;

CREATE TABLE "V19StandardChange" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT,
    "maxMinutes" INTEGER NOT NULL,
    "rollbackPlan" TEXT,
    "state" TEXT NOT NULL DEFAULT 'proposed',
    "proposedBy" TEXT NOT NULL,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "retiredBy" TEXT,
    "retiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "V19StandardChange_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "V19StandardChange_organizationId_state_idx" ON "V19StandardChange"("organizationId", "state");
