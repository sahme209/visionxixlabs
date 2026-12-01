-- Public deployment status badges, one token per repository and environment.
CREATE TABLE "DeploymentBadge" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "DeploymentBadge_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeploymentBadge_token_key" ON "DeploymentBadge"("token");
CREATE INDEX "DeploymentBadge_organizationId_environmentId_repositoryFullName_idx" ON "DeploymentBadge"("organizationId", "environmentId", "repositoryFullName");
