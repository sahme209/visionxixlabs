-- Pipeline speed: repositories where V19 cancels replaced GitHub Actions runs automatically.
CREATE TABLE "PipelineAutoCancel" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "enabledByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PipelineAutoCancel_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PipelineAutoCancel_organizationId_repositoryFullName_key" ON "PipelineAutoCancel"("organizationId", "repositoryFullName");
CREATE INDEX "PipelineAutoCancel_repositoryFullName_idx" ON "PipelineAutoCancel"("repositoryFullName");
