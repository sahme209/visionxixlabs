/**
 * Approval waits on Governance → Approvers (owners and admins): how long deploy and merge approvals have
 * really waited in the last 30 days, which ones lapsed with nobody deciding, which are waiting too long now,
 * and whether one person is carrying nearly every approval.
 *
 * Pure. Facts are read by approvalWaitsFacts.ts. Emergency bypass requests are left out (they are a second
 * owner agreeing, not the environment's rule). A request counts as answered at the moment its last needed
 * approval arrived; it lapsed when it expired (or sits past its expiry) without enough approvals. Requests
 * a person rejected, dismissed or V19 closed are counted but never called slow or lapsed.
 */

export const WAIT_DAYS = 30;
/** A request still waiting after this long is named. */
export const LONG_WAIT_HOURS = 4;
/** An environment whose median answer takes longer than this (over at least SLOW_MIN_ANSWERED requests) is named. */
export const SLOW_MEDIAN_HOURS = 8;
export const SLOW_MIN_ANSWERED = 3;
/** One person giving at least this share of at least LOAD_MIN_APPROVALS approvals is named. */
export const LOAD_SHARE = 0.8;
export const LOAD_MIN_APPROVALS = 5;
const HOUR = 3_600_000;

export interface AwApproval { userId: string; at: Date }
export interface AwRequest { id: string; environmentId: string; requestedBy: string; required: number; approvals: AwApproval[]; status: string; createdAt: Date; expiresAt: Date }
export interface AwEnvironment { id: string; name: string }
export interface AwFacts { environments: AwEnvironment[]; requests: AwRequest[]; labels: Record<string, string>; /** True when the read hit its row limit: counts are then a lower bound. */ capped: boolean }

export type AwKind = "lapsed" | "waiting_long" | "slow" | "one_person";
export interface AwNeed { kind: AwKind; tone: "bad" | "wait"; title: string; detail: string; href: string; action: string }
export interface AwRow { environmentId: string; name: string; requests: number; answered: number; medianHours: number | null; lapsed: number; waiting: number }
export interface ApprovalWaitsScene { tone: "ok" | "wait" | "bad"; headline: string; sub: string; needs: AwNeed[]; rows: AwRow[] }

const QUEUE = "#deploy-approvals-heading";
const GROUPS = "#approver-groups-heading";
const HANDOFFS = "#agent-handoffs-heading";

function plural(n: number, one: string, many = `${one}s`): string { return `${n} ${n === 1 ? one : many}`; }
export function hoursText(h: number): string {
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} days`;
}
function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
/** Distinct approvals other than the requester's, oldest first. */
function counted(r: AwRequest): AwApproval[] {
  const seen = new Set<string>();
  return r.approvals
    .filter((a) => a.userId !== r.requestedBy && !Number.isNaN(a.at.getTime()))
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .filter((a) => (seen.has(a.userId) ? false : (seen.add(a.userId), true)));
}

/** When the request got its last needed approval, or null. */
export function answeredAt(r: AwRequest): Date | null {
  const need = Math.max(1, r.required);
  const a = counted(r);
  return a.length >= need ? a[need - 1]!.at : null;
}

export function approvalWaits(f: AwFacts, now: Date): ApprovalWaitsScene {
  const since = now.getTime() - WAIT_DAYS * 24 * HOUR;
  const requests = f.requests.filter((r) => r.createdAt.getTime() >= since);
  const envName = new Map(f.environments.map((e) => [e.id, e.name]));
  const needs: AwNeed[] = [];
  const rows: AwRow[] = [];
  const longWaits: Array<{ r: AwRequest; hours: number }> = [];

  const byEnv = new Map<string, AwRequest[]>();
  for (const r of requests) byEnv.set(r.environmentId, [...(byEnv.get(r.environmentId) ?? []), r]);

  for (const [envId, list] of byEnv) {
    const name = envName.get(envId) ?? "a deleted environment";
    const waits: number[] = [];
    let lapsed = 0;
    let waiting = 0;
    for (const r of list) {
      const done = answeredAt(r);
      if (done) { waits.push((done.getTime() - r.createdAt.getTime()) / HOUR); continue; }
      const expired = r.status === "expired" || (r.status === "pending" && r.expiresAt.getTime() <= now.getTime());
      if (expired) { lapsed += 1; continue; }
      if (r.status === "pending") {
        waiting += 1;
        const hours = (now.getTime() - r.createdAt.getTime()) / HOUR;
        if (hours >= LONG_WAIT_HOURS) longWaits.push({ r, hours });
      }
    }
    const med = median(waits);
    rows.push({ environmentId: envId, name, requests: list.length, answered: waits.length, medianHours: med, lapsed, waiting });
    if (lapsed) {
      needs.push({ kind: "lapsed", tone: lapsed >= 2 ? "bad" : "wait", title: `${plural(lapsed, "request")} for ${name} lapsed with nobody deciding`, detail: `In the last ${WAIT_DAYS} days ${lapsed === 1 ? "one request" : `${lapsed} requests`} waited the full 24 hours and expired, so whoever asked had to ask again. More approvers, or handing routine approvals to the Agent, keeps this from happening.`, href: GROUPS, action: "Add approvers" });
    }
    if (med !== null && waits.length >= SLOW_MIN_ANSWERED && med > SLOW_MEDIAN_HOURS) {
      needs.push({ kind: "slow", tone: "wait", title: `Approvals for ${name} take about ${hoursText(med)}`, detail: `That's the middle wait across ${plural(waits.length, "approved request")} in the last ${WAIT_DAYS} days. An approver can hand routine deploys to the Agent within limits, so a live person decides only what's new.`, href: HANDOFFS, action: "See Agent hand-offs" });
    }
  }

  longWaits.sort((a, b) => b.hours - a.hours);
  if (longWaits.length) {
    const top = longWaits[0]!;
    const where = envName.get(top.r.environmentId) ?? "a deleted environment";
    const asker = f.labels[top.r.requestedBy] ?? "someone who left";
    const more = longWaits.length > 1 ? ` ${plural(longWaits.length - 1, "other request")} ${longWaits.length === 2 ? "has" : "have"} waited over ${LONG_WAIT_HOURS} h too.` : "";
    needs.push({ kind: "waiting_long", tone: "wait", title: `${asker} has waited ${hoursText(top.hours)} for ${where}`, detail: `The request is still open and expires 24 hours after it was made.${more}`, href: QUEUE, action: "Open the queue" });
  }

  // Who gives the approvals: one person carrying nearly all of them is a single point of failure.
  const given = new Map<string, number>();
  for (const r of requests) for (const a of counted(r)) given.set(a.userId, (given.get(a.userId) ?? 0) + 1);
  const total = [...given.values()].reduce((s, n) => s + n, 0);
  const [topId, topCount] = [...given.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  if (total >= LOAD_MIN_APPROVALS && topCount / total >= LOAD_SHARE) {
    const who = f.labels[topId] ?? "Someone who left";
    needs.push({ kind: "one_person", tone: "wait", title: `${who} gave ${topCount} of the last ${total} approvals`, detail: `When they're away, deploys wait. Add another approver to the groups they sit in, or ask a second person to take turns.`, href: GROUPS, action: "Share the load" });
  }

  const order: Record<AwKind, number> = { lapsed: 0, waiting_long: 1, slow: 2, one_person: 3 };
  needs.sort((a, b) => (a.tone === b.tone ? order[a.kind] - order[b.kind] : a.tone === "bad" ? -1 : 1));
  rows.sort((a, b) => b.requests - a.requests || a.name.localeCompare(b.name));
  const bad = needs.some((n) => n.tone === "bad");
  const tone: ApprovalWaitsScene["tone"] = bad ? "bad" : needs.length ? "wait" : "ok";
  const answered = rows.reduce((s, r) => s + r.answered, 0);
  const overall = median(requests.flatMap((r) => { const d = answeredAt(r); return d ? [(d.getTime() - r.createdAt.getTime()) / HOUR] : []; }));
  const headline = needs.length ? `${plural(needs.length, "thing")} slowed approvals down` : requests.length ? "Approvals are being answered in time" : "No approval requests yet";
  const subParts = [requests.length ? `${plural(requests.length, "request")} in the last ${WAIT_DAYS} days, ${answered} approved${overall !== null ? `, usually within ${hoursText(overall)}` : ""}.` : `Nothing asked for approval in the last ${WAIT_DAYS} days.`];
  if (f.capped) subParts.push("Only the most recent requests were read, so the counts may be low.");
  return { tone, headline, sub: subParts.join(" "), needs, rows };
}
