-- V19 Hosting: Git auto-deploy can wait for the commit's GitHub checks to pass.
ALTER TABLE "HostingTarget" ADD COLUMN "autoDeployWaitChecks" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "HostingTarget" ADD COLUMN "autoDeployPendingSha" TEXT;
ALTER TABLE "HostingTarget" ADD COLUMN "autoDeployPendingSince" TIMESTAMP(3);
ALTER TABLE "HostingTarget" ADD COLUMN "autoDeployCheckState" TEXT;
ALTER TABLE "HostingTarget" ADD COLUMN "autoDeployCheckNote" TEXT;
ALTER TABLE "HostingTarget" ADD COLUMN "autoDeployCheckAt" TIMESTAMP(3);
CREATE INDEX "HostingTarget_autoDeployPendingSha_idx" ON "HostingTarget"("autoDeployPendingSha");
