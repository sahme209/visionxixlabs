-- Data security round 7: customer-managed key for V19 Secrets.
CREATE TABLE "WorkspaceCustomerKey" (
    "organizationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'aws_kms',
    "region" TEXT NOT NULL,
    "roleArn" TEXT NOT NULL,
    "keyArn" TEXT NOT NULL,
    "wrappedDataKey" TEXT NOT NULL,
    "dataKeyId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "lastUsedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceCustomerKey_pkey" PRIMARY KEY ("organizationId")
);
