-- Deploy processes round 2: lifecycles, releases and release runs.
ALTER TABLE "DeployProcess" ADD COLUMN "lifecycleId" TEXT;

CREATE TABLE "DeployLifecycle" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phases" JSONB NOT NULL,
    "digest" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DeployLifecycle_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeployLifecycle_organizationId_slug_key" ON "DeployLifecycle"("organizationId", "slug");
CREATE INDEX "DeployLifecycle_organizationId_idx" ON "DeployLifecycle"("organizationId");

CREATE TABLE "DeployRelease" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "processId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "versionKey" TEXT NOT NULL,
    "processVersion" INTEGER NOT NULL,
    "processDigest" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "sourceKind" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL,
    "lifecycleId" TEXT NOT NULL,
    "lifecycleDigest" TEXT NOT NULL,
    "lifecyclePhases" JSONB NOT NULL,
    "variablesDigests" JSONB NOT NULL,
    "notes" TEXT,
    "digest" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeployRelease_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeployRelease_processId_versionKey_key" ON "DeployRelease"("processId", "versionKey");
CREATE INDEX "DeployRelease_organizationId_processId_idx" ON "DeployRelease"("organizationId", "processId");

CREATE TABLE "DeployReleaseRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "part" INTEGER NOT NULL DEFAULT 0,
    "parts" JSONB NOT NULL,
    "executionIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "variableDrift" TEXT NOT NULL,
    "startedByUserId" TEXT NOT NULL,
    "reason" TEXT,
    "decisions" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "DeployReleaseRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DeployReleaseRun_organizationId_releaseId_idx" ON "DeployReleaseRun"("organizationId", "releaseId");
CREATE INDEX "DeployReleaseRun_status_idx" ON "DeployReleaseRun"("status");

-- Releases never change after they are written.
CREATE OR REPLACE FUNCTION "deploy_release_immutable"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'DeployRelease rows never change';
  END IF;
  IF current_setting('v19.audit_erase', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'DeployRelease rows are deleted only with the workspace';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "deploy_release_immutable" BEFORE UPDATE OR DELETE ON "DeployRelease" FOR EACH ROW EXECUTE FUNCTION "deploy_release_immutable"();
