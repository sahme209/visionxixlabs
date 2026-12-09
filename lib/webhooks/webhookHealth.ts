/**
 * Webhook health (pure): which of a workspace's webhooks have stopped, are about to stop, are losing events
 * or answer slowly, and whether security alerts reach any webhook at all. Facts are read by
 * webhookHealthFacts.ts; drawn by components/cockpit/WebhookHealth.tsx at the top of cockpit Webhooks.
 * Test deliveries (webhook.ping) never count. Read-only: it never retries, switches on or revokes anything.
 */
import { endpointSubscribesTo } from "./webhookEventKinds";

/** Window for delivery counts. */
export const HEALTH_DAYS = 7;
/** Events given up on (per webhook, in the window) that make a red line instead of amber. */
export const LOST_BAD = 5;
/** Failures in a row, as a share of the switch-off threshold, that count as close to switching off. */
export const NEAR_OFF_SHARE = 0.5;
/** Never call a webhook close to switching off below this many failures in a row. */
export const NEAR_OFF_MIN = 5;
/** Usual reply time (ms) above which a webhook is called slow; deliveries time out at 10 s. */
export const SLOW_MS = 5000;
/** Delivered events needed before a usual reply time is judged. */
export const SLOW_MIN_DELIVERED = 10;

export interface WhEndpoint { id: string; name: string; subscribedEvents: string[]; consecutiveFailures: number; autoDisableThreshold: number }
export interface WhDelivery { endpointId: string; eventId: string; status: string; httpStatus: number | null; errorMessage: string | null; attemptedAt: Date | null; respondedAt: Date | null; createdAt: Date }
export interface WhFacts { endpoints: WhEndpoint[]; deliveries: WhDelivery[]; /** True when the delivery read hit its row limit: counts are then a lower bound. */ capped: boolean }

export type WhKind = "switched_off" | "lost" | "near_off" | "slow" | "security_unrouted";
export interface WhNeed { kind: WhKind; tone: "bad" | "wait"; title: string; detail: string; href: string; action: string }
export interface WhRow { endpointId: string; name: string; delivered: number; lost: number; failingInARow: number; usualMs: number | null; off: boolean }
export interface WebhookHealthScene { tone: "ok" | "wait" | "bad"; headline: string; sub: string; needs: WhNeed[]; rows: WhRow[] }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const ADD = "#add-webhook";
export const endpointAnchor = (id: string) => `#webhook-${id}`;

export function msText(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export const isSwitchedOff = (e: WhEndpoint) => e.consecutiveFailures >= e.autoDisableThreshold;

/** Why the last given-up event failed, in plain words, or null when nothing was recorded. */
export function lastReason(d: WhDelivery | undefined): string | null {
  if (!d) return null;
  if (d.httpStatus) return `the receiver answered HTTP ${d.httpStatus}`;
  if (d.respondedAt === null && d.attemptedAt !== null) return "the receiver didn't answer in time or couldn't be reached";
  return null;
}

export function webhookHealth(f: WhFacts, now: Date): WebhookHealthScene {
  const since = now.getTime() - HEALTH_DAYS * 86_400_000;
  const recent = f.deliveries.filter((d) => d.createdAt.getTime() >= since);
  const needs: WhNeed[] = [];
  const rows: WhRow[] = [];

  for (const e of f.endpoints) {
    const mine = recent.filter((d) => d.endpointId === e.id);
    const deliveredEvents = new Set(mine.filter((d) => d.status === "delivered").map((d) => d.eventId));
    const lostRows = mine.filter((d) => d.status === "deadletter" && !deliveredEvents.has(d.eventId));
    const lostEvents = new Set(lostRows.map((d) => d.eventId));
    const times = mine.filter((d) => d.status === "delivered" && d.attemptedAt && d.respondedAt).map((d) => d.respondedAt!.getTime() - d.attemptedAt!.getTime()).filter((ms) => ms >= 0);
    const usualMs = times.length >= SLOW_MIN_DELIVERED ? median(times) : null;
    const off = isSwitchedOff(e);
    rows.push({ endpointId: e.id, name: e.name, delivered: deliveredEvents.size, lost: lostEvents.size, failingInARow: e.consecutiveFailures, usualMs, off });
    const href = endpointAnchor(e.id);

    if (off) {
      needs.push({ kind: "switched_off", tone: "bad", title: `${e.name} is switched off`, detail: `It failed ${plural(e.consecutiveFailures, "delivery")} in a row, so V19 stopped sending to it and events since then were not delivered there. Fix the receiver, then send a test: a delivered test switches it back on.`, href, action: "Send a test" });
    } else if (e.consecutiveFailures >= Math.max(NEAR_OFF_MIN, Math.ceil(e.autoDisableThreshold * NEAR_OFF_SHARE))) {
      const left = e.autoDisableThreshold - e.consecutiveFailures;
      needs.push({ kind: "near_off", tone: "wait", title: `${e.name} has failed ${plural(e.consecutiveFailures, "delivery")} in a row`, detail: `After ${plural(left, "more failure")} V19 switches it off and stops sending to it. Check the receiver now and send a test.`, href, action: "Send a test" });
    }
    if (lostEvents.size > 0) {
      const latest = [...lostRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      const why = lastReason(latest);
      needs.push({ kind: "lost", tone: lostEvents.size >= LOST_BAD ? "bad" : "wait", title: `${plural(lostEvents.size, "event")} to ${e.name} ${lostEvents.size === 1 ? "was" : "were"} never delivered`, detail: `In the last ${HEALTH_DAYS} days V19 retried and then gave up${why ? `; the last time ${why}` : ""}. Those events won't be sent again, so anything they should have started there didn't happen.`, href, action: "See deliveries" });
    }
    if (!off && usualMs !== null && usualMs > SLOW_MS) {
      needs.push({ kind: "slow", tone: "wait", title: `${e.name} usually takes ${msText(usualMs)} to answer`, detail: `That's the middle reply time across ${plural(times.length, "delivered event")} in the last ${HEALTH_DAYS} days. Deliveries time out at 10 s and are retried, so a receiver that answers first and works afterwards stays reliable.`, href, action: "See deliveries" });
    }
  }

  const live = f.endpoints.filter((e) => !isSwitchedOff(e));
  if (f.endpoints.length > 0 && !live.some((e) => endpointSubscribesTo(e.subscribedEvents, "security.alert_raised"))) {
    needs.push({ kind: "security_unrouted", tone: "wait", title: "Security alerts reach email only", detail: "No working webhook receives security.alert_raised, so a new owner, a removed company sign-in or break-glass access shows up in owners' email but not in your chat or incident tool. Add the event to a webhook you already watch.", href: ADD, action: "Add a webhook" });
  }

  const order: Record<WhKind, number> = { switched_off: 0, lost: 1, near_off: 2, slow: 3, security_unrouted: 4 };
  needs.sort((a, b) => (a.tone === b.tone ? order[a.kind] - order[b.kind] : a.tone === "bad" ? -1 : 1));
  const tone: WebhookHealthScene["tone"] = needs.some((n) => n.tone === "bad") ? "bad" : needs.length ? "wait" : "ok";
  const headline = needs.length ? `${plural(needs.length, "webhook problem")} to look at` : f.endpoints.length ? "Webhooks are delivering" : "No webhooks yet";
  const sent = rows.reduce((n, r) => n + r.delivered, 0);
  const subParts = [f.endpoints.length ? `${plural(f.endpoints.length, "webhook")}, ${plural(sent, "event")} delivered in the last ${HEALTH_DAYS} days. Test deliveries aren't counted.` : "Add a webhook to send V19 events to your own tools."];
  if (f.capped) subParts.push("V19 read only the most recent deliveries, so counts may be low.");
  return { tone, headline, sub: subParts.join(" "), needs, rows };
}
