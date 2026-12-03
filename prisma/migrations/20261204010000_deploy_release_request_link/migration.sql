-- A deploy can name the desktop release request it carries out.
ALTER TABLE "DeploymentExecution" ADD COLUMN "releaseRequestId" TEXT;
CREATE INDEX "DeploymentExecution_releaseRequest_idx" ON "DeploymentExecution"("organizationId", "releaseRequestId", "createdAt");
