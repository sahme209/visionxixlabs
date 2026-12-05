-- Workspace IP allow list and the record of requests from outside it.
CREATE TABLE "WorkspaceNetworkPolicy" (
    "organizationId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'off',
    "entries" JSONB NOT NULL DEFAULT '[]',
    "applyToApiKeys" BOOLEAN NOT NULL DEFAULT false,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkspaceNetworkPolicy_pkey" PRIMARY KEY ("organizationId")
);

CREATE TABLE "NetworkPolicyObservation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "surface" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NetworkPolicyObservation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NetworkPolicyObservation_organizationId_subject_ip_surface_key" ON "NetworkPolicyObservation"("organizationId", "subject", "ip", "surface");
CREATE INDEX "NetworkPolicyObservation_organizationId_lastSeenAt_idx" ON "NetworkPolicyObservation"("organizationId", "lastSeenAt");
