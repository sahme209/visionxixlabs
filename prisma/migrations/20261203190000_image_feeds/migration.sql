-- Image feeds: read-only container registry views. No registry secrets are stored.
CREATE TABLE "ImageFeed" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "image" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastReadAt" TIMESTAMP(3),
    "lastError" TEXT,
    CONSTRAINT "ImageFeed_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ImageFeed_organizationId_name_key" ON "ImageFeed"("organizationId", "name");
