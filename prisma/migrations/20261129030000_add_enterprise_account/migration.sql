-- CreateTable
CREATE TABLE "EnterpriseAccount" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnterpriseAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnterpriseAdmin" (
    "id" TEXT NOT NULL,
    "enterpriseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnterpriseAdmin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnterpriseWorkspace" (
    "id" TEXT NOT NULL,
    "enterpriseId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "linkedByUserId" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnterpriseWorkspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnterpriseLinkCode" (
    "id" TEXT NOT NULL,
    "enterpriseId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnterpriseLinkCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EnterpriseAdmin_userId_idx" ON "EnterpriseAdmin"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "EnterpriseAdmin_enterpriseId_userId_key" ON "EnterpriseAdmin"("enterpriseId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "EnterpriseWorkspace_organizationId_key" ON "EnterpriseWorkspace"("organizationId");

-- CreateIndex
CREATE INDEX "EnterpriseWorkspace_enterpriseId_idx" ON "EnterpriseWorkspace"("enterpriseId");

-- CreateIndex
CREATE UNIQUE INDEX "EnterpriseLinkCode_codeHash_key" ON "EnterpriseLinkCode"("codeHash");

-- CreateIndex
CREATE INDEX "EnterpriseLinkCode_enterpriseId_idx" ON "EnterpriseLinkCode"("enterpriseId");

