-- V19 Watch status pages: incidents a person posts, and email subscribers (double opt-in).
CREATE TABLE "WatchPageIncident" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "impact" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "serviceIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updates" JSONB NOT NULL DEFAULT '[]',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchPageIncident_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WatchPageIncident_pageId_startedAt_idx" ON "WatchPageIncident"("pageId", "startedAt");
CREATE INDEX "WatchPageIncident_organizationId_idx" ON "WatchPageIncident"("organizationId");

CREATE TABLE "WatchPageSubscriber" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "unsubscribedAt" TIMESTAMP(3),
    "confirmSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WatchPageSubscriber_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WatchPageSubscriber_pageId_email_key" ON "WatchPageSubscriber"("pageId", "email");
CREATE INDEX "WatchPageSubscriber_organizationId_idx" ON "WatchPageSubscriber"("organizationId");
