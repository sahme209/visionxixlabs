/**
 * Auditor Room (pure). A paid, read-only room the customer opens for their auditor: one regulator
 * framework, one period, open for AUDITOR_ROOM.openDays after payment. The auditor draws a
 * reproducible random sample of production changes and sees the full evidence V19 holds for each.
 *
 * No I/O. The link token is an HMAC of the room id, so the owner can show the link again at any
 * time; closing the room, a refund or expiry stops it working because the room state is checked
 * on every view.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { AUDITOR_ROOM } from "@/lib/billing/paidAddOns";
import type { RegulatorFramework, RegulatorPack } from "./regulatorPack";
import type { ChangeReport, ChangeRow } from "./changeReport";

import type { AuditorRoomState } from "./auditorRoomShared";
export { AUDITOR_ROOM_STATE_LABEL, type AuditorRoomState } from "./auditorRoomShared";

export interface AuditorRoomRecord {
  id: string; organizationId: string; framework: RegulatorFramework; periodFrom: Date; periodTo: Date;
  auditorLabel: string; closedAt: Date | null; createdAt: Date;
}
export interface AuditorRoomPurchase { status: string; appliedAt: Date | null; refundedAmountCents: number }

/** When the room stops working: openDays after payment. */
export function roomExpiresAt(purchase: AuditorRoomPurchase | null): Date | null {
  if (!purchase?.appliedAt) return null;
  return new Date(purchase.appliedAt.getTime() + AUDITOR_ROOM.openDays * 86_400_000);
}

/** The room's state from its own record and its purchase. Only "open" lets the auditor in. */
export function auditorRoomState(room: Pick<AuditorRoomRecord, "closedAt"> & { closedReason?: string | null }, purchase: AuditorRoomPurchase | null, now: Date): AuditorRoomState {
  if (room.closedAt) return room.closedReason === "refunded" ? "refunded" : "closed";
  if (!purchase) return "awaiting_payment";
  if (purchase.status === "refunded" || purchase.status === "partially_refunded" || purchase.refundedAmountCents > 0) return "refunded";
  if (purchase.status === "failed" || purchase.status === "expired") return "payment_failed";
  if (purchase.status !== "paid" || !purchase.appliedAt) return "awaiting_payment";
  const expires = roomExpiresAt(purchase)!;
  return now >= expires ? "expired" : "open";
}


export type AuditorRoomInputError = "framework_invalid" | "period_invalid" | "period_too_long" | "auditor_label_invalid";
const LABEL_RE = /^[\p{L}\p{N} &.,'()-]{2,80}$/u;
/** A room covers at most 15 months, the longest audit period V19 expects (a SOX year plus a quarter). */
export const MAX_ROOM_PERIOD_DAYS = 456;

export function validateAuditorRoomInput(input: { framework: unknown; from: unknown; to: unknown; auditorLabel: unknown }, isFramework: (s: string | null) => s is RegulatorFramework, now: Date):
  { ok: true; value: { framework: RegulatorFramework; periodFrom: Date; periodTo: Date; auditorLabel: string } } | { ok: false; error: AuditorRoomInputError } {
  if (typeof input.framework !== "string" || !isFramework(input.framework)) return { ok: false, error: "framework_invalid" };
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (typeof input.from !== "string" || typeof input.to !== "string" || !day.test(input.from) || !day.test(input.to)) return { ok: false, error: "period_invalid" };
  const periodFrom = new Date(`${input.from}T00:00:00.000Z`);
  const periodTo = new Date(`${input.to}T23:59:59.999Z`);
  if (Number.isNaN(periodFrom.getTime()) || Number.isNaN(periodTo.getTime()) || periodFrom > periodTo || periodFrom > now) return { ok: false, error: "period_invalid" };
  if (periodTo.getTime() - periodFrom.getTime() > MAX_ROOM_PERIOD_DAYS * 86_400_000) return { ok: false, error: "period_too_long" };
  const auditorLabel = typeof input.auditorLabel === "string" ? input.auditorLabel.trim().replace(/\s+/g, " ") : "";
  if (!LABEL_RE.test(auditorLabel)) return { ok: false, error: "auditor_label_invalid" };
  return { ok: true, value: { framework: input.framework, periodFrom, periodTo, auditorLabel } };
}

/** The room's link token: "<roomId>.<hmac>". Stable, so the owner can copy it again. */
export function auditorRoomToken(roomId: string, secret: string): string {
  const mac = createHmac("sha256", secret).update(`v19.auditor_room:${roomId}`).digest("base64url");
  return `${roomId}.${mac}`;
}

/** The room id a token grants, or null when the token was not made with this secret. */
export function verifyAuditorRoomToken(token: string, secret: string): string | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const roomId = token.slice(0, dot);
  if (!/^[a-z0-9]{10,40}$/.test(roomId)) return null;
  const expected = Buffer.from(auditorRoomToken(roomId, secret));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given) ? roomId : null;
}

/** One change an auditor can sample, with every piece of evidence V19 holds for it. */
export interface SampleItem {
  ref: string; kind: "deployment" | "governed_change" | "agent_action"; date: string; what: string; environment: string;
  requestedBy: string; approvedBy: string; review: string; checks: string; changeTicket: string; outcome: string; rollback: string; exceptions: string[];
}

/** The sampling population: every production change the pack counts, in a stable order. */
export function samplePopulation(report: Pick<ChangeReport, "rows">, pack: Pick<RegulatorPack, "governedChanges" | "agentRequests">): SampleItem[] {
  const deploys: SampleItem[] = report.rows.filter((r: ChangeRow) => r.production).map((r) => ({
    ref: `deployment:${r.id}`, kind: "deployment", date: r.date, what: `${r.repository} at ${r.commit.slice(0, 12) || r.ref}`, environment: r.environment,
    requestedBy: r.triggeredBy, approvedBy: r.approvedBy || r.bypassApprovedBy, review: r.reviewEvidence, checks: r.checks, changeTicket: r.changeTicket, outcome: r.outcome, rollback: r.rollback, exceptions: [...r.exceptions],
  }));
  const governed: SampleItem[] = pack.governedChanges.filter((g) => g.production).map((g) => ({
    ref: `change:${g.id}`, kind: "governed_change", date: g.date, what: `${g.kind} on ${g.target}`, environment: g.environment,
    requestedBy: g.requestedBy, approvedBy: g.approved ? "approved in V19" : g.emergency ? "emergency, agreed by a second owner" : "", review: g.approved ? "approval by someone other than the requester" : "",
    checks: "", changeTicket: g.changeTicket ?? "", outcome: g.status, rollback: g.hasRollbackPlan ? "rollback plan recorded" : "", exceptions: [],
  }));
  const agents: SampleItem[] = pack.agentRequests.filter((a) => a.outcome !== null || a.status === "approved").map((a) => ({
    ref: `agent:${a.id}`, kind: "agent_action", date: a.date, what: `${a.agentName}: ${a.actionKind} on ${a.target}`, environment: "production",
    requestedBy: a.agentName, approvedBy: a.decidedBy ?? (a.policyDecision === "allow" ? "allowed by policy" : ""), review: a.decidedBy ? "decided by a person" : "",
    checks: "", changeTicket: "", outcome: a.outcome ?? a.status, rollback: "", exceptions: [],
  }));
  return [...deploys, ...governed, ...agents].sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
}

/**
 * A reproducible random sample without replacement: the same population, size and seed always give
 * the same rows, so the auditor and the customer can both re-draw it. Seeded by SHA-256 so nobody
 * at V19 or the customer can steer which rows are picked once the seed is chosen.
 */
export function drawSample<T extends { ref: string }>(population: readonly T[], size: number, seed: string): T[] {
  const n = Math.max(0, Math.min(Math.floor(size), AUDITOR_ROOM.maxSampleSize, population.length));
  const score = (ref: string) => createHash("sha256").update(`${seed}\u0000${ref}`).digest("hex");
  return [...population].map((item) => ({ item, s: score(item.ref) })).sort((a, b) => a.s.localeCompare(b.s)).slice(0, n).map((x) => x.item);
}

/** Sample size from a query value: a whole number from 1 to the maximum, else the default. */
export function parseSampleSize(raw: string | null | undefined): number {
  const n = raw && /^\d{1,4}$/.test(raw) ? Number(raw) : AUDITOR_ROOM.defaultSampleSize;
  return Math.min(Math.max(n, 1), AUDITOR_ROOM.maxSampleSize);
}

/** A seed the auditor types (letters, digits, dashes), else a default tied to the room. */
export function parseSeed(raw: string | null | undefined, roomId: string): string {
  return raw && /^[A-Za-z0-9-]{1,40}$/.test(raw) ? raw : `room-${roomId}`;
}

/** CSV of a sample; formula-like cells are neutralised. */
export function sampleCsv(items: readonly SampleItem[], header: { framework: string; from: string; to: string; seed: string; packDigest: string }): string {
  const cell = (v: unknown) => {
    let s = Array.isArray(v) ? v.join(" ") : v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cols: (keyof SampleItem)[] = ["ref", "kind", "date", "what", "environment", "requestedBy", "approvedBy", "review", "checks", "changeTicket", "outcome", "rollback", "exceptions"];
  return [`# ${header.framework}, ${header.from} to ${header.to}, sample of ${items.length}, seed ${header.seed}`, cols.join(","), ...items.map((i) => cols.map((k) => cell(i[k])).join(",")), `# regulator pack sha256: ${header.packDigest}`].join("\n") + "\n";
}

/** The closing record's digest: what was shared, how often, and when the room ended. */
export function closingDigest(input: { roomId: string; framework: string; periodFrom: string; periodTo: string; views: number; packDigests: readonly string[]; closedAt: string; reason: string }): string {
  return createHash("sha256").update(JSON.stringify({ ...input, packDigests: [...new Set(input.packDigests)].sort() })).digest("hex");
}

/**
 * The "never opened" promise: if the auditor never opens the room, the owner gets the full price
 * back. It holds from payment until this many days after the room's 90 days end, and only while
 * the room has no recorded view. One refund per room.
 */
export const NEVER_OPENED_REFUND_DAYS_AFTER_END = 30;

export type NeverOpenedRefund =
  | { ok: true; amountCents: number; until: Date }
  | { ok: false; reason: "not_paid" | "already_refunded" | "opened" | "window_passed" };

export function neverOpenedRefund(room: { viewCount: number }, purchase: (AuditorRoomPurchase & { pricePaidCents: number }) | null, now: Date): NeverOpenedRefund {
  if (!purchase || purchase.status === "pending" || purchase.status === "failed" || purchase.status === "expired" || !purchase.appliedAt) return { ok: false, reason: "not_paid" };
  if (purchase.status === "refunded" || purchase.status === "partially_refunded" || purchase.refundedAmountCents > 0) return { ok: false, reason: "already_refunded" };
  if (purchase.status !== "paid") return { ok: false, reason: "not_paid" };
  if (room.viewCount > 0) return { ok: false, reason: "opened" };
  const until = new Date(roomExpiresAt(purchase)!.getTime() + NEVER_OPENED_REFUND_DAYS_AFTER_END * 86_400_000);
  if (now >= until) return { ok: false, reason: "window_passed" };
  return { ok: true, amountCents: purchase.pricePaidCents, until };
}

/** What the owner sees before paying: how many changes the auditor could sample, and a few of them. */
export interface AuditorRoomPreview {
  population: number;
  byKind: Record<SampleItem["kind"], number>;
  /** Changes with at least one exception the pack already flags. */
  withExceptions: number;
  /** A few rows drawn the same way the room draws its sample, with the same evidence columns. */
  rows: SampleItem[];
}
export const PREVIEW_ROWS = 3;

export function auditorRoomPreview(population: readonly SampleItem[], seed: string): AuditorRoomPreview {
  const byKind = { deployment: 0, governed_change: 0, agent_action: 0 } as Record<SampleItem["kind"], number>;
  for (const item of population) byKind[item.kind] += 1;
  return { population: population.length, byKind, withExceptions: population.filter((i) => i.exceptions.length > 0).length, rows: drawSample(population, PREVIEW_ROWS, seed) };
}
