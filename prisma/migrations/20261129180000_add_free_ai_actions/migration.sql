-- Starter actions: free AI actions on an open model. Additive.
CREATE TABLE "StarterAction" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StarterAction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StarterAction_organizationId_correlationId_key" ON "StarterAction"("organizationId", "correlationId");
CREATE INDEX "StarterAction_organizationId_month_idx" ON "StarterAction"("organizationId", "month");
