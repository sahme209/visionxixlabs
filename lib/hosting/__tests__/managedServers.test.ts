import { describe, expect, it } from "vitest";
import {
  serverGap,
  bootScript, launchClientToken, machineAction, MANAGED_SERVER, MANAGED_SERVER_SIZES, managedServerButton, managedServerDates, managedServerPhase,
  managedServersLive, managedServersRenewable, managedServersWaitReason, paidUntil, renewalReminderDue, validManagedServerName, type PeriodPurchase,
} from "../managedServers";
import { findAddOn, isOfferedAddOn } from "@/lib/billing/addOnCatalog";
import { offeredPaidAddOns } from "@/lib/billing/paidAddOns";
import { serviceSavingsCents } from "@/lib/billing/servicePricing";

const DAY = 86_400_000;
const t0 = new Date("2026-12-10T00:00:00Z");
const at = (days: number) => new Date(t0.getTime() + days * DAY);
const paid = (days: number, extra: Partial<PeriodPurchase> = {}): PeriodPurchase => ({ id: `p${days}`, status: "paid", appliedAt: at(days), refundedAmountCents: 0, createdAt: at(days), ...extra });

describe("V19-run server prices", () => {
  it("covers V19's own AWS cost for every size, with the price on the button", () => {
    for (const s of MANAGED_SERVER_SIZES) {
      expect(s.priceCents).toBeGreaterThan(s.awsCostCents);
      expect(managedServerButton(s)).toContain(`$${s.priceCents / 100} for 30 days`);
      const addOn = findAddOn(s.sku);
      expect(addOn?.category).toBe("services");
      expect(addOn?.priceCents).toBe(s.priceCents);
      expect(addOn?.deliveredAICreditsCents).toBe(0);
      expect(isOfferedAddOn(addOn!)).toBe(false); // never sold as a credit pack
    }
  });

  it("is offered only when paid add-ons AND this add-on are switched on", () => {
    expect(managedServersLive({})).toBe(false);
    expect(managedServersLive({ V19_PAID_ADDONS: "on" })).toBe(false);
    expect(managedServersLive({ V19_PAID_ADDONS: "on", V19_MANAGED_SERVERS: "on" }, new Date("2026-12-21T00:00:00Z"))).toBe(true);
    expect(managedServersLive({ V19_PAID_ADDONS: "on", V19_MANAGED_SERVERS: "on" }, new Date("2026-12-20T23:59:59Z"))).toBe(false);
    expect(offeredPaidAddOns({ V19_PAID_ADDONS: "on" }).map((a) => a.key)).toEqual(["auditor_room"]);
    expect(offeredPaidAddOns({ V19_PAID_ADDONS: "on", V19_MANAGED_SERVERS: "on" }, new Date("2026-12-21T00:00:00Z")).map((a) => a.key)).toEqual(["auditor_room", "managed_servers"]);
    expect(offeredPaidAddOns({ V19_PAID_ADDONS: "on", V19_MANAGED_SERVERS: "on" }, new Date("2026-12-07T12:00:00Z")).map((a) => a.key)).toEqual(["auditor_room"]);
    expect(offeredPaidAddOns({ V19_MANAGED_SERVERS: "on" })).toEqual([]);
    const on = { V19_PAID_ADDONS: "on", V19_MANAGED_SERVERS: "on" };
    // Renewing an existing server is not held by AWS's notice period for new customers.
    expect(managedServersRenewable(on)).toBe(true);
    expect(managedServersRenewable({ V19_PAID_ADDONS: "on" })).toBe(false);
    expect(managedServersWaitReason(on, new Date("2026-12-10T00:00:00Z"))).toMatch(/^New customers can start V19-run servers from December 21, 2026, 14 days after we announced Amazon Web Services/);
    expect(managedServersWaitReason(on, new Date("2026-12-21T00:00:00Z"))).toBeNull();
    expect(managedServersWaitReason({}, new Date("2026-12-10T00:00:00Z"))).toBeNull();
  });
});

describe("paid time", () => {
  it("adds 30 days per paid purchase, back to back, and ignores unpaid or refunded ones", () => {
    expect(paidUntil([])).toBeNull();
    expect(paidUntil([paid(0)])).toEqual(at(30));
    // Renewed early: the new period starts where the old one ends.
    expect(paidUntil([paid(0), paid(20)])).toEqual(at(60));
    // Renewed late: the new period starts at payment.
    expect(paidUntil([paid(0), paid(35)])).toEqual(at(65));
    expect(paidUntil([paid(0), paid(20, { status: "pending", appliedAt: null })])).toEqual(at(30));
    expect(paidUntil([paid(0), paid(20, { refundedAmountCents: 5900 })])).toEqual(at(30));
  });
});

describe("lifecycle", () => {
  const facts = (over: Partial<Parameters<typeof managedServerPhase>[0]> = {}) => ({ paidUntil: at(30), cancelledAt: null, deletedAt: null, createdAt: at(0), ...over });

  it("runs while paid, keeps running through the grace days, then stops, then is deleted after the hold", () => {
    expect(managedServerPhase(facts({ paidUntil: null }), at(0.5))).toBe("awaiting_payment");
    expect(managedServerPhase(facts({ paidUntil: null }), at(2))).toBe("deleted"); // abandoned checkout
    expect(managedServerPhase(facts(), at(10))).toBe("running");
    expect(managedServerPhase(facts(), at(31))).toBe("grace");
    expect(managedServerPhase(facts(), at(30 + MANAGED_SERVER.graceDays))).toBe("stopped");
    expect(managedServerPhase(facts(), at(30 + MANAGED_SERVER.holdDays))).toBe("deleted");
  });

  it("a cancelled server runs to the end of its paid time and stops then, with no grace", () => {
    const f = facts({ cancelledAt: at(5) });
    expect(managedServerPhase(f, at(10))).toBe("cancelled");
    expect(managedServerPhase(f, at(30.5))).toBe("stopped");
    expect(managedServerDates(f).stopsAt).toEqual(at(30));
    expect(managedServerDates(facts()).stopsAt).toEqual(at(30 + MANAGED_SERVER.graceDays));
    expect(managedServerDates(facts()).deletedAfter).toEqual(at(30 + MANAGED_SERVER.holdDays));
  });

  it("only touches the machine when the phase asks for it", () => {
    expect(machineAction("awaiting_payment", "none")).toBe("none");
    expect(machineAction("running", "none")).toBe("launch");
    expect(machineAction("running", "terminated")).toBe("launch");
    expect(machineAction("running", "stopped")).toBe("start");
    expect(machineAction("running", "running")).toBe("none");
    expect(machineAction("grace", "running")).toBe("none");
    expect(machineAction("cancelled", "running")).toBe("none");
    expect(machineAction("stopped", "running")).toBe("stop");
    expect(machineAction("stopped", "stopped")).toBe("none");
    expect(machineAction("deleted", "stopped")).toBe("terminate");
    expect(machineAction("deleted", "none")).toBe("none");
  });

  it("reminds once per paid period, inside the last 7 days, never after a cancel", () => {
    expect(renewalReminderDue(facts(), null, at(20))).toBe(false);
    expect(renewalReminderDue(facts(), null, at(24))).toBe(true);
    expect(renewalReminderDue(facts(), at(30), at(24))).toBe(false);
    expect(renewalReminderDue(facts({ cancelledAt: at(1) }), null, at(24))).toBe(false);
    expect(renewalReminderDue(facts(), null, at(31))).toBe(false);
  });
});

describe("boot script and names", () => {
  const cmd = `curl -fsSL https://raw.githubusercontent.com/sahme209/visionxixlabs/main/deploy/hosting/install.sh | sudo bash -s -- --token v19he_${"a".repeat(32)} --agent-sha256 ${"0".repeat(64)}`;
  it("runs only the V19 Hosting install command", () => {
    const script = bootScript(cmd);
    expect(script.startsWith("#!/bin/bash\n")).toBe(true);
    expect(script).toContain("| bash -s -- --token v19he_");
    expect(() => bootScript(`${cmd}; rm -rf /`)).toThrow("install_command_unexpected");
  });
  it("uses one AWS idempotency token per launch", () => {
    expect(launchClientToken("abc", 1)).not.toBe(launchClientToken("abc", 2));
    expect(launchClientToken("x".repeat(80), 1).length).toBeLessThanOrEqual(64);
  });
  it("accepts the same names as hosting servers", () => {
    expect(validManagedServerName("web-1")).toBe(true);
    expect(validManagedServerName("Web 1")).toBe(false);
    expect(validManagedServerName("-web")).toBe(false);
  });
});

describe("what the free part saved", () => {
  it("counts free services at list price plus any waived charge", () => {
    expect(serviceSavingsCents({ services: 4, freeServices: 10, listCents: 0, chargedCents: 0, reason: "within_free" })).toBe(6000);
    expect(serviceSavingsCents({ services: 12, freeServices: 10, listCents: 3000, chargedCents: 0, reason: "before_charging_starts" })).toBe(15000 + 3000);
    expect(serviceSavingsCents({ services: 12, freeServices: 10, listCents: 3000, chargedCents: 3000, reason: "charged" })).toBe(15000);
    expect(serviceSavingsCents({ services: 0, freeServices: 10, listCents: 0, chargedCents: 0, reason: "within_free" })).toBe(0);
  });
});

describe("the workspace's own reason for a V19-run server", () => {
  it("names the hosted apps that have no server yet, with the free way first", () => {
    expect(serverGap(["web"], 0)).toBe("Your app web has no server to run on yet. Add any server you rent for free, or let V19 start one with no cloud account of your own.");
    expect(serverGap(["web", "api"], 2)).toBe("Your apps web and api have no server to run on yet. Add them to one of your servers for free, or let V19 start one.");
    expect(serverGap(["a", "b", "c", "d", "e"], 1)).toMatch(/^Your apps a, b, c and 2 more have no server/);
  });
  it("names nothing when every app has a server", () => {
    expect(serverGap([], 0)).toBeNull();
  });
});
