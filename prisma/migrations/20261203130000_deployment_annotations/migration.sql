-- Deployment tags and append-only notes.
ALTER TABLE "DeploymentExecution" ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "DeploymentExecution" ADD COLUMN "annotations" JSONB;
