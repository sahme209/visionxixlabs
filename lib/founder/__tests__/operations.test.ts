import { describe, expect, it } from "vitest";
import { attentionItems, failurePct, type MoneyOps, type PlatformHealth } from "../operations";
import { checklistProgress } from "../ownerChecklist";

const now = new Date("2026-12-01T10:00:00Z");
const money: MoneyOps = { openInvoices: 0, openInvoiceCents: 0, overdueInvoices: 0, overdueInvoiceCents: 0, pastDuePlans: 0, trialsEndingSoon: 0, cancellingPlans: 0, refunds30: 0, refunds30Cents: 0, openDisputes: 0, openDisputeCents: 0, lostDisputes: 0, lastStripeEventAt: now.toISOString(), stripeEvents7: 3, stripeEventTypes7: [] };
const platform: PlatformHealth = { deployments7: 10, deploymentsFailed7: 0, deploymentFailurePct: 0, byConclusion7: [], openDeploymentIncidents: [], openStatusIncidents: 0, webhookAttempts7: 0, webhookDelivered7: 0, webhookGaveUp7: 0, auditStreams: 0, auditStreamsFailing: 0 };

describe("attentionItems", () => {
  it("is empty when everything is fine and the list is done", () => {
    const allDone = { done: Object.fromEntries(["sign_security_policies", "w9", "insurance_certificate", "csa_star", "apple_installer_cert", "winget_token", "github_app_secret_scanning", "stripe_ach", "walkthrough_videos"].map((k) => [k, { at: now.toISOString(), by: "a" }])) };
    expect(attentionItems(money, platform, checklistProgress(allDone, now), now)).toEqual([]);
  });
  it("lists failures before warnings and covers money, platform and the owner list", () => {
    const items = attentionItems(
      { ...money, openDisputes: 1, openDisputeCents: 5_000, pastDuePlans: 2, lastStripeEventAt: "2026-11-01T00:00:00Z" },
      { ...platform, deploymentsFailed7: 4, deployments7: 10, deploymentFailurePct: 40, openDeploymentIncidents: [{ severity: "critical", count: 1 }, { severity: "low", count: 3 }], webhookGaveUp7: 1 },
      checklistProgress({ done: {} }, now), now);
    expect(items[0]).toMatchObject({ tone: "failure", area: "money" });
    expect(items.findIndex((i) => i.tone === "attention")).toBeGreaterThan(items.map((i) => i.tone).lastIndexOf("failure"));
    expect(items.map((i) => i.text).join("\n")).toMatch(/1 card dispute open \(\$50\)/);
    expect(items.map((i) => i.text).join("\n")).toMatch(/1 high or critical deployment incident/);
    expect(items.map((i) => i.text).join("\n")).toMatch(/40% of deployments failed/);
    expect(items.map((i) => i.text).join("\n")).toMatch(/No Stripe event received/);
    expect(items.some((i) => i.area === "owner" && i.href === "#owner-checklist")).toBe(true);
  });
  it("skips parts that could not be read and ignores a few failures", () => {
    expect(attentionItems(null, { ...platform, deploymentsFailed7: 2, deploymentFailurePct: 100, deployments7: 2 }, null, now)).toEqual([]);
  });
  it("computes the failure rate", () => {
    expect(failurePct(1, 3)).toBe(33.3);
    expect(failurePct(0, 0)).toBeNull();
  });
});
