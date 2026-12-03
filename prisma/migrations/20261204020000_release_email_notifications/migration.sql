-- Release email notifications: members subscribe their own verified address; deliveries are sent once.
CREATE TABLE "ReleaseEmailSubscription" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL DEFAULT '',
    "events" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ReleaseEmailSubscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReleaseEmailSubscription_scope_key" ON "ReleaseEmailSubscription"("organizationId", "userId", "environmentId");
CREATE INDEX "ReleaseEmailSubscription_org_idx" ON "ReleaseEmailSubscription"("organizationId");

CREATE TABLE "ReleaseEmailDelivery" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deliveryKey" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReleaseEmailDelivery_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReleaseEmailDelivery_key" ON "ReleaseEmailDelivery"("organizationId", "userId", "deliveryKey");
CREATE INDEX "ReleaseEmailDelivery_org_idx" ON "ReleaseEmailDelivery"("organizationId", "createdAt");
