-- V19 Kubernetes agent (round 3): clusters that report, and the objects they last reported.
CREATE TABLE "KubeCluster" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "environment" TEXT,
    "apiKeyId" TEXT NOT NULL,
    "agentVersion" TEXT NOT NULL,
    "namespaces" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "unreadable" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "lastReportAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "KubeCluster_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "KubeCluster_organizationId_name_key" ON "KubeCluster"("organizationId", "name");
CREATE INDEX "KubeCluster_organizationId_lastReportAt_idx" ON "KubeCluster"("organizationId", "lastReportAt");

CREATE TABLE "KubeLiveObject" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clusterId" TEXT NOT NULL,
    "apiVersion" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "namespace" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "generation" INTEGER,
    "labels" JSONB NOT NULL,
    "spec" JSONB,
    "status" JSONB NOT NULL,
    "revision" TEXT,
    "warnings" JSONB NOT NULL,
    "health" TEXT NOT NULL,
    "healthReason" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "observedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "KubeLiveObject_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "KubeLiveObject_clusterId_kind_namespace_name_key" ON "KubeLiveObject"("clusterId", "kind", "namespace", "name");
CREATE INDEX "KubeLiveObject_organizationId_clusterId_idx" ON "KubeLiveObject"("organizationId", "clusterId");
