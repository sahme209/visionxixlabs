-- Kubernetes gap 1: rendered Helm charts and Kustomize builds sent by CI (Secret values sealed before saving).
CREATE TABLE "KubeRenderedManifest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "repository" TEXT NOT NULL,
    "commit" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "renderer" TEXT NOT NULL,
    "manifests" TEXT NOT NULL,
    "objects" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "KubeRenderedManifest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "KubeRenderedManifest_organizationId_repository_commit_source_key" ON "KubeRenderedManifest"("organizationId", "repository", "commit", "source");
CREATE INDEX "KubeRenderedManifest_organizationId_createdAt_idx" ON "KubeRenderedManifest"("organizationId", "createdAt");
