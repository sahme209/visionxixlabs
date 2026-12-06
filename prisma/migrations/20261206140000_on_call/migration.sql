-- V19 On-call: schedules, overrides, escalation policies and pages. Additive: five new tables, no change to existing rows.
CREATE TABLE "OnCallSchedule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timeZone" TEXT NOT NULL DEFAULT 'UTC',
    "rotationStartAt" TIMESTAMP(3) NOT NULL,
    "shiftHours" INTEGER NOT NULL DEFAULT 168,
    "participantUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OnCallSchedule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OnCallSchedule_organizationId_idx" ON "OnCallSchedule"("organizationId");

CREATE TABLE "OnCallOverride" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OnCallOverride_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OnCallOverride_organizationId_scheduleId_endsAt_idx" ON "OnCallOverride"("organizationId", "scheduleId", "endsAt");

CREATE TABLE "OnCallEscalationPolicy" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "severities" TEXT[] DEFAULT ARRAY['high', 'critical']::TEXT[],
    "stepsJson" JSONB NOT NULL,
    "repeatTimes" INTEGER NOT NULL DEFAULT 0,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OnCallEscalationPolicy_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OnCallEscalationPolicy_organizationId_idx" ON "OnCallEscalationPolicy"("organizationId");

CREATE TABLE "OnCallPage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'triggered',
    "stepIndex" INTEGER NOT NULL DEFAULT 0,
    "currentUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "notifiedUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "triggeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextEscalationAt" TIMESTAMP(3),
    "acknowledgedByUserId" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OnCallPage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OnCallPage_incidentId_key" ON "OnCallPage"("incidentId");
CREATE INDEX "OnCallPage_organizationId_status_idx" ON "OnCallPage"("organizationId", "status");
CREATE INDEX "OnCallPage_status_nextEscalationAt_idx" ON "OnCallPage"("status", "nextEscalationAt");

CREATE TABLE "OnCallPageEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "userIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "channel" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OnCallPageEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OnCallPageEvent_organizationId_pageId_createdAt_idx" ON "OnCallPageEvent"("organizationId", "pageId", "createdAt");
