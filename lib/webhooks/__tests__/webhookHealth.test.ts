import { describe, expect, it } from "vitest";
import { webhookHealth, msText, lastReason, type WhDelivery, type WhEndpoint, type WhFacts } from "../webhookHealth";

const now = new Date("2026-12-09T12:00:00Z");
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);
const ep = (o: Partial<WhEndpoint> = {}): WhEndpoint => ({ id: "e1", name: "Pager bridge", subscribedEvents: ["*"], consecutiveFailures: 0, autoDisableThreshold: 50, ...o });
let n = 0;
const del = (o: Partial<WhDelivery> = {}): WhDelivery => { n += 1; const at = o.createdAt ?? ago(1); return { endpointId: "e1", eventId: `ev${n}`, status: "delivered", httpStatus: 200, errorMessage: null, attemptedAt: at, respondedAt: new Date(at.getTime() + 200), createdAt: at, ...o }; };
const facts = (o: Partial<WhFacts> = {}): WhFacts => ({ endpoints: [ep()], deliveries: [], capped: false, ...o });

describe("webhookHealth", () => {
  it("is quiet when every webhook delivers and security alerts are routed", () => {
    const s = webhookHealth(facts({ deliveries: [del(), del()] }), now);
    expect(s.tone).toBe("ok");
    expect(s.headline).toBe("Webhooks are delivering");
    expect(s.rows[0]).toMatchObject({ delivered: 2, lost: 0, usualMs: null });
  });

  it("is ok with no webhooks and never nags about security alerts then", () => {
    const s = webhookHealth(facts({ endpoints: [] }), now);
    expect(s.tone).toBe("ok");
    expect(s.needs).toEqual([]);
    expect(s.headline).toBe("No webhooks yet");
  });

  it("calls a switched-off webhook bad and says a delivered test switches it back on", () => {
    const s = webhookHealth(facts({ endpoints: [ep({ consecutiveFailures: 50 })] }), now);
    expect(s.tone).toBe("bad");
    expect(s.needs[0]).toMatchObject({ kind: "switched_off", tone: "bad", href: "#webhook-e1", action: "Send a test" });
    expect(s.needs[0].detail).toContain("a delivered test switches it back on");
    // A switched-off webhook doesn't carry security alerts either.
    expect(s.needs.some((x) => x.kind === "security_unrouted")).toBe(true);
    expect(s.rows[0].off).toBe(true);
  });

  it("warns when half the switch-off threshold is reached, never below five", () => {
    expect(webhookHealth(facts({ endpoints: [ep({ consecutiveFailures: 25 })] }), now).needs[0]).toMatchObject({ kind: "near_off", tone: "wait" });
    expect(webhookHealth(facts({ endpoints: [ep({ consecutiveFailures: 24 })] }), now).needs).toEqual([]);
    expect(webhookHealth(facts({ endpoints: [ep({ consecutiveFailures: 4, autoDisableThreshold: 6 })] }), now).needs).toEqual([]);
    const s = webhookHealth(facts({ endpoints: [ep({ consecutiveFailures: 5, autoDisableThreshold: 6 })] }), now);
    expect(s.needs[0].detail).toContain("After 1 more failure");
  });

  it("counts events given up on once each, with the receiver's last answer, red from five", () => {
    const lost = [del({ eventId: "a", status: "deadletter", httpStatus: 500, createdAt: ago(5) }), del({ eventId: "a", status: "deadletter", httpStatus: 503, createdAt: ago(2) })];
    const s = webhookHealth(facts({ deliveries: lost }), now);
    expect(s.needs[0]).toMatchObject({ kind: "lost", tone: "wait", title: "1 event to Pager bridge was never delivered", action: "See deliveries" });
    expect(s.needs[0].detail).toContain("HTTP 503");
    const five = Array.from({ length: 5 }, () => del({ status: "deadletter", httpStatus: null, respondedAt: null }));
    const b = webhookHealth(facts({ deliveries: five }), now);
    expect(b.needs[0]).toMatchObject({ kind: "lost", tone: "bad" });
    expect(b.needs[0].detail).toContain("didn't answer in time");
  });

  it("ignores deliveries older than the window", () => {
    const s = webhookHealth(facts({ deliveries: [del({ status: "deadletter", createdAt: ago(24 * 8) })] }), now);
    expect(s.tone).toBe("ok");
  });

  it("calls a receiver slow only from ten delivered events with a middle reply over 5 s", () => {
    const slow = (k: number) => Array.from({ length: k }, () => { const at = ago(3); return del({ attemptedAt: at, createdAt: at, respondedAt: new Date(at.getTime() + 6200) }); });
    expect(webhookHealth(facts({ deliveries: slow(9) }), now).needs).toEqual([]);
    const s = webhookHealth(facts({ deliveries: slow(10) }), now);
    expect(s.needs[0]).toMatchObject({ kind: "slow", tone: "wait", title: "Pager bridge usually takes 6.2 s to answer" });
  });

  it("says security alerts reach email only when no working webhook takes them", () => {
    const s = webhookHealth(facts({ endpoints: [ep({ subscribedEvents: ["deployment.blocked"] })] }), now);
    expect(s.needs).toHaveLength(1);
    expect(s.needs[0]).toMatchObject({ kind: "security_unrouted", href: "#add-webhook" });
    expect(webhookHealth(facts({ endpoints: [ep({ subscribedEvents: ["security.alert_raised"] })] }), now).needs).toEqual([]);
  });

  it("puts red lines first and notes a capped read", () => {
    const s = webhookHealth(facts({ capped: true, endpoints: [ep({ id: "e1", consecutiveFailures: 30 }), ep({ id: "e2", name: "Old", consecutiveFailures: 60 })] }), now);
    expect(s.needs.map((x) => x.kind)).toEqual(["switched_off", "near_off"]);
    expect(s.headline).toBe("2 webhook problems to look at");
    expect(s.sub).toContain("counts may be low");
  });

  it("formats times and reasons plainly", () => {
    expect(msText(420)).toBe("420 ms");
    expect(msText(5400)).toBe("5.4 s");
    expect(lastReason(undefined)).toBeNull();
    expect(lastReason(del({ httpStatus: null, attemptedAt: null, respondedAt: null }))).toBeNull();
  });
});
