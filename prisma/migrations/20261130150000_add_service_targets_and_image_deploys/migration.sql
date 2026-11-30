-- Per-service deployment targets for build-once image deploys, and image details on executions.
CREATE TABLE "ServiceDeploymentTarget" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'aws',
    "roleArn" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "ecsCluster" TEXT NOT NULL,
    "ecsService" TEXT NOT NULL,
    "containerName" TEXT NOT NULL,
    "imageRepository" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceDeploymentTarget_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ServiceDeploymentTarget_environmentId_repositoryFullName_key" ON "ServiceDeploymentTarget"("environmentId", "repositoryFullName");
CREATE INDEX "ServiceDeploymentTarget_organizationId_idx" ON "ServiceDeploymentTarget"("organizationId");

ALTER TABLE "DeploymentExecution" ADD COLUMN "deployMode" TEXT NOT NULL DEFAULT 'restart';
ALTER TABLE "DeploymentExecution" ADD COLUMN "artifactDigest" TEXT;
