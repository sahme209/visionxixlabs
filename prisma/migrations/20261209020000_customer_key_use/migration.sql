-- Data security round 27: key use log for a workspace's own encryption key.
CREATE TABLE "WorkspaceCustomerKeyUse" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "error" TEXT,
    "awsRequestId" TEXT,
    "keyArn" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceCustomerKeyUse_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WorkspaceCustomerKeyUse_organizationId_at_idx" ON "WorkspaceCustomerKeyUse"("organizationId", "at");
