-- Firewall rule hits for hosted apps: requests each rule matched per slot per minute (kept 7 days).
CREATE TABLE "HostingFirewallHit" (
    "id" BIGSERIAL NOT NULL,
    "organizationId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "count" INTEGER NOT NULL,

    CONSTRAINT "HostingFirewallHit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "HostingFirewallHit_organizationId_appId_at_idx" ON "HostingFirewallHit"("organizationId", "appId", "at");
CREATE INDEX "HostingFirewallHit_at_idx" ON "HostingFirewallHit"("at");
