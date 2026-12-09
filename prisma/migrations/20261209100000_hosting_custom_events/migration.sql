-- CreateTable
CREATE TABLE "HostingEventSample" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "name" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "props" JSONB NOT NULL,

    CONSTRAINT "HostingEventSample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HostingEventSample_organizationId_appId_environmentId_at_idx" ON "HostingEventSample"("organizationId", "appId", "environmentId", "at");

-- CreateIndex
CREATE INDEX "HostingEventSample_at_idx" ON "HostingEventSample"("at");
