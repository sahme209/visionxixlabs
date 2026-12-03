-- Opt-in desktop crash reports (scrubbed; no account, workspace or personal data).
CREATE TABLE "DesktopCrashReport" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "stack" JSONB NOT NULL,
    "appVersion" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "arch" TEXT NOT NULL,
    "view" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DesktopCrashReport_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DesktopCrashReport_fingerprint_idx" ON "DesktopCrashReport"("fingerprint", "createdAt");
CREATE INDEX "DesktopCrashReport_createdAt_idx" ON "DesktopCrashReport"("createdAt");
