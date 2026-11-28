-- AlterTable
ALTER TABLE "DeploymentCheckResult" ADD COLUMN     "artifactDigest" TEXT;

-- CreateIndex
CREATE INDEX "DeploymentCheckResult_organizationId_checkKey_releaseRef_idx" ON "DeploymentCheckResult"("organizationId", "checkKey", "releaseRef");

