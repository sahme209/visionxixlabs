-- AlterTable
ALTER TABLE "ChatApprovalChannel" ADD COLUMN "serviceUrl" TEXT;

-- CreateTable
CREATE TABLE "ChatTenantBinding" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalTenantId" TEXT NOT NULL,
    "boundByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatTenantBinding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChatTenantBinding_organizationId_provider_key" ON "ChatTenantBinding"("organizationId", "provider");
