-- Terraform plan review: facts V19 keeps from a plan CI sent (never the plan or any value).
CREATE TABLE "TerraformPlanReview" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "repository" TEXT NOT NULL,
    "commit" TEXT NOT NULL,
    "root" TEXT NOT NULL,
    "workspace" TEXT NOT NULL DEFAULT '',
    "environment" TEXT NOT NULL DEFAULT '',
    "tool" TEXT NOT NULL,
    "facts" JSONB NOT NULL,
    "digest" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TerraformPlanReview_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TerraformPlanReview_scope_key" ON "TerraformPlanReview"("organizationId", "repository", "commit", "root", "workspace", "environment");
CREATE INDEX "TerraformPlanReview_organizationId_createdAt_idx" ON "TerraformPlanReview"("organizationId", "createdAt");
