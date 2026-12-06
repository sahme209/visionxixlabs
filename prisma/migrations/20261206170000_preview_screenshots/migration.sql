-- Preview window pictures: an opt-in workspace setting and one row per picture kept with a visit.
ALTER TABLE "WorkspacePreviewPolicy" ADD COLUMN "screenshots" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "PreviewScreenshot" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "visitId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "path" TEXT NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PreviewScreenshot_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PreviewScreenshot_visitId_position_key" ON "PreviewScreenshot"("visitId", "position");
CREATE INDEX "PreviewScreenshot_organizationId_createdAt_idx" ON "PreviewScreenshot"("organizationId", "createdAt");
