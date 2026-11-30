-- Per-repository deploy targets that run the customer's own GitHub Actions workflow.
CREATE TABLE "WorkflowDeploymentTarget" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "repositoryFullName" TEXT NOT NULL,
    "workflowFile" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowDeploymentTarget_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkflowDeploymentTarget_environmentId_repositoryFullName_key" ON "WorkflowDeploymentTarget"("environmentId", "repositoryFullName");
CREATE INDEX "WorkflowDeploymentTarget_organizationId_idx" ON "WorkflowDeploymentTarget"("organizationId");
