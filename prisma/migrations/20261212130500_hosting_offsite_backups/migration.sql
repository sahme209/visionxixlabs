-- Off-server backups for V19 Hosting into the customer's own S3 bucket.
CREATE TABLE IF NOT EXISTS "HostingOffsiteTarget" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "region" TEXT NOT NULL,
  "bucket" TEXT NOT NULL,
  "prefix" TEXT NOT NULL,
  "roleArn" TEXT NOT NULL,
  "createdByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HostingOffsiteTarget_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "HostingOffsiteTarget_organizationId_key" ON "HostingOffsiteTarget"("organizationId");

CREATE TABLE IF NOT EXISTS "HostingOffsiteCopy" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "serverId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "file" TEXT NOT NULL,
  "objectKey" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "handedAt" TIMESTAMP(3),
  "sizeBytes" BIGINT,
  "error" TEXT,
  "copiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HostingOffsiteCopy_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "HostingOffsiteCopy_organizationId_source_name_file_key" ON "HostingOffsiteCopy"("organizationId", "source", "name", "file");
CREATE INDEX IF NOT EXISTS "HostingOffsiteCopy_serverId_status_idx" ON "HostingOffsiteCopy"("serverId", "status");
