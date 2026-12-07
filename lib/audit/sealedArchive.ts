/**
 * Sealed 7-year archive (paid add-on, memo 2026-12-05). Pure and deterministic.
 *
 * V19 keeps a write-once copy of each sealed audit window in its own storage, locked in S3 Object
 * Lock compliance mode for seven years after the window ends. Nobody can shorten or delete that
 * lock, V19 included. Each object is one self-verifying bundle: the seal plus every event and record
 * it covers, so anyone can recompute the seal's roots offline without V19.
 *
 * Paid by card for 12 months at a time, never renewed automatically. What is archived stays locked
 * for its full seven years whether or not the workspace renews; renewal only keeps new windows coming.
 *
 * The archive also closes a loop in retention: when a policy removes history only after a copy
 * exists outside V19, an archived window counts as that copy (see planRetention).
 *
 * The free path stays next to it: stream the audit trail to your own bucket (Audit streams).
 */
import { createHash } from "node:crypto";
import { canonicalJson, eventsRoot, recordsRoot, sealHash, type SealableEvent, type SealableRecord, type SealRecord } from "./sealKernel";
import { subprocessorInUse, subprocessorNoticeWait } from "@/lib/trust/documentLibrary";
import { AWS_SUBPROCESSOR } from "@/lib/trust/trustCenter";

const DAY_MS = 86_400_000;

export const SEALED_ARCHIVE = {
  sku: "sealed_archive",
  /** Proposal: $290 for 12 months (two months free against $29/month). Needs the owner's yes. */
  priceCents: 29_000,
  periodDays: 365,
  /** Years each window stays locked, counted from the end of the window. */
  retainYears: 7,
  /** Windows archived per workspace per run; the next run continues. */
  maxWindowsPerRun: 25,
  /** Reminder before the paid year ends. */
  reminderDays: 14,
  bundleFormat: "v19-sealed-window-v1",
} as const;

/** The archive's own switch, on top of V19_PAID_ADDONS: its price is its own live price change. */
export function sealedArchiveLive(env: Record<string, string | undefined> = process.env, now: Date = new Date()): boolean {
  return env.V19_PAID_ADDONS === "on" && env.V19_SEALED_ARCHIVE === "on" && subprocessorInUse(AWS_SUBPROCESSOR, now);
}

/**
 * Whether this workspace can buy a year now. A workspace that has bought before already has its
 * data on AWS, so it can renew while AWS's notice period for new customers is still running.
 */
export function sealedArchiveOpenTo(state: ArchiveState, env: Record<string, string | undefined> = process.env, now: Date = new Date()): boolean {
  const switchedOn = env.V19_PAID_ADDONS === "on" && env.V19_SEALED_ARCHIVE === "on";
  return switchedOn && (state !== "not_started" || subprocessorInUse(AWS_SUBPROCESSOR, now));
}

/** Why a new workspace can't buy yet, when only the subprocessor notice holds it back. */
export function sealedArchiveWaitReason(state: ArchiveState, env: Record<string, string | undefined> = process.env, now: Date = new Date()): string | null {
  const switchedOn = env.V19_PAID_ADDONS === "on" && env.V19_SEALED_ARCHIVE === "on";
  return switchedOn && !sealedArchiveOpenTo(state, env, now) ? subprocessorNoticeWait(AWS_SUBPROCESSOR, "the sealed archive") : null;
}

export interface ArchivePurchase { status: string; appliedAt: Date | null; refundedAmountCents: number }

export type ArchiveState = "not_started" | "active" | "lapsed";

/**
 * The paid years, in order. A year starts at its payment, or, when it was bought while another year
 * was still running, where that one ends, so renewing early never loses days. Refunded or unpaid
 * purchases never count.
 */
export function archivePeriods(purchases: readonly ArchivePurchase[]): Array<{ from: Date; to: Date }> {
  const paid = purchases
    .filter((p) => p.status === "paid" && p.appliedAt && p.refundedAmountCents === 0)
    .map((p) => p.appliedAt!.getTime())
    .sort((a, b) => a - b);
  const out: Array<{ from: Date; to: Date }> = [];
  for (const at of paid) {
    const prevEnd = out.at(-1)?.to.getTime() ?? -Infinity;
    const from = Math.max(at, prevEnd);
    out.push({ from: new Date(from), to: new Date(from + SEALED_ARCHIVE.periodDays * DAY_MS) });
  }
  return out;
}

/** Active while a paid year covers now; activeUntil is the end of the run of back-to-back years. */
export function archiveStatus(purchases: readonly ArchivePurchase[], now: Date): { state: ArchiveState; activeUntil: Date | null } {
  const periods = archivePeriods(purchases);
  if (!periods.length) return { state: "not_started", activeUntil: null };
  const t = now.getTime();
  const current = periods.findIndex((p) => p.from.getTime() <= t && t < p.to.getTime());
  if (current < 0) {
    const ended = periods.filter((p) => p.to.getTime() <= t).at(-1);
    return ended ? { state: "lapsed", activeUntil: ended.to } : { state: "not_started", activeUntil: null };
  }
  let end = periods[current].to;
  for (const p of periods.slice(current + 1)) if (p.from.getTime() === end.getTime()) end = p.to;
  return { state: "active", activeUntil: end };
}

/** Seven years after the window ends; never in the past, because a lock must end in the future. */
export function retainUntil(windowEnd: Date, now: Date): Date {
  const end = new Date(windowEnd.getTime());
  end.setUTCFullYear(end.getUTCFullYear() + SEALED_ARCHIVE.retainYears);
  return end.getTime() > now.getTime() + DAY_MS ? end : new Date(now.getTime() + DAY_MS);
}

/** One object per window, named so a listing reads in order and a different seal can never overwrite it. */
export function archiveObjectKey(organizationId: string, sequence: number, hash: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(organizationId) || !Number.isInteger(sequence) || sequence < 1 || !/^[0-9a-f]{64}$/.test(hash)) throw new Error("archive_key_invalid");
  return `v19-archive/${organizationId}/seal-${String(sequence).padStart(10, "0")}-${hash.slice(0, 16)}.json.gz`;
}

export interface ArchivableSeal { sequence: number; purgedAt: Date | null; createdAt: Date }

/**
 * Which windows to archive now, oldest first: every sealed window that still has its history and
 * is not archived yet, older windows included (that's the backfill). Nothing while not active.
 */
export function planArchive(input: { state: ArchiveState; seals: readonly ArchivableSeal[]; archived: ReadonlySet<number>; max?: number }): { archive: number[]; alreadyRemoved: number } {
  if (input.state !== "active") return { archive: [], alreadyRemoved: 0 };
  const max = input.max ?? SEALED_ARCHIVE.maxWindowsPerRun;
  const archive: number[] = [];
  let alreadyRemoved = 0;
  for (const s of [...input.seals].sort((a, b) => a.sequence - b.sequence)) {
    if (input.archived.has(s.sequence)) continue;
    if (s.purgedAt) { alreadyRemoved++; continue; }
    if (archive.length < max) archive.push(s.sequence);
  }
  return { archive, alreadyRemoved };
}

const iso = (d: Date) => d.toISOString();
const sealFields = (s: SealRecord) => ({
  organizationId: s.organizationId, sequence: s.sequence, fromCreatedAt: iso(s.fromCreatedAt), toCreatedAt: iso(s.toCreatedAt),
  eventCount: s.eventCount, eventsRoot: s.eventsRoot, prevSealHash: s.prevSealHash, sealHash: s.sealHash,
  version: s.version ?? 1, recordCount: s.recordCount ?? null, recordsRoot: s.recordsRoot ?? null,
  signature: s.signature ?? null, signatureKeyId: s.signatureKeyId ?? null,
});

export type BundleResult = { ok: true; body: string; sha256: string } | { ok: false; error: "seal_hash_mismatch" | "events_changed" | "records_changed" };

/**
 * Builds the archived bundle for one window, refusing a window that no longer matches its seal:
 * a tampered window is kept as evidence and reported, never archived as if it were genuine.
 */
export function buildArchiveBundle(seal: SealRecord, events: readonly SealableEvent[], records: readonly SealableRecord[], archivedAt: Date): BundleResult {
  if (sealHash(seal) !== seal.sealHash) return { ok: false, error: "seal_hash_mismatch" };
  if (events.length !== seal.eventCount || eventsRoot(events) !== seal.eventsRoot) return { ok: false, error: "events_changed" };
  const v2 = seal.version === 2;
  if (v2 && (records.length !== (seal.recordCount ?? 0) || recordsRoot(records) !== seal.recordsRoot)) return { ok: false, error: "records_changed" };
  // canonicalJson writes a Date as {}, so every timestamp goes in as its ISO string.
  const bundleEvents = events.map((e) => ({ ...e, createdAt: iso(e.createdAt) }));
  const bundleRecords = v2 ? records.map((r) => ({ ...r, occurredAt: iso(r.occurredAt), createdAt: iso(r.createdAt) })) : [];
  const body = canonicalJson({ format: SEALED_ARCHIVE.bundleFormat, archivedAt: iso(archivedAt), seal: sealFields(seal), events: bundleEvents, records: bundleRecords });
  return { ok: true, body, sha256: createHash("sha256").update(body).digest("hex") };
}

const asDate = (v: unknown) => (typeof v === "string" ? new Date(v) : v);

/**
 * Checks a downloaded bundle offline: the seal hash recomputes and the events (and records) still
 * produce the seal's roots. This is what an auditor runs; it needs no V19 account.
 */
export function verifyArchiveBundle(body: string): { ok: true; sequence: number; sealHash: string; events: number; records: number } | { ok: false; error: string } {
  let doc: Record<string, unknown>;
  try { doc = JSON.parse(body) as Record<string, unknown>; } catch { return { ok: false, error: "not_json" }; }
  if (doc.format !== SEALED_ARCHIVE.bundleFormat || typeof doc.seal !== "object" || !doc.seal) return { ok: false, error: "unknown_format" };
  const s = doc.seal as Record<string, unknown>;
  const seal = { ...s, fromCreatedAt: asDate(s.fromCreatedAt), toCreatedAt: asDate(s.toCreatedAt) } as unknown as SealRecord;
  const events = (Array.isArray(doc.events) ? doc.events : []).map((e: Record<string, unknown>) => ({ ...e, createdAt: asDate(e.createdAt) })) as SealableEvent[];
  const records = (Array.isArray(doc.records) ? doc.records : []).map((r: Record<string, unknown>) => ({ ...r, createdAt: asDate(r.createdAt), occurredAt: asDate(r.occurredAt) })) as SealableRecord[];
  if (sealHash(seal) !== seal.sealHash) return { ok: false, error: "seal_hash_mismatch" };
  if (events.length !== seal.eventCount || eventsRoot(events) !== seal.eventsRoot) return { ok: false, error: "events_changed" };
  if (seal.version === 2 && (records.length !== (seal.recordCount ?? 0) || recordsRoot(records) !== seal.recordsRoot)) return { ok: false, error: "records_changed" };
  return { ok: true, sequence: seal.sequence, sealHash: seal.sealHash, events: events.length, records: records.length };
}

export type ArchiveOffer = "none" | "quiet" | "full";

/**
 * How prominently to offer the archive, so it shows up only when it answers a real need:
 *   - full: retention is waiting for a copy outside V19 and no audit stream gives one, or the owner
 *     chose to keep six years or more;
 *   - quiet: one line, for everyone else who can buy;
 *   - none: already archiving, or the add-on is switched off.
 */
export function archiveOffer(input: { live: boolean; state: ArchiveState; retentionDays: number | null; stoppedBy: string; enabledStreams: number }): ArchiveOffer {
  if (!input.live || input.state === "active") return "none";
  if (input.stoppedBy === "not_streamed" && input.enabledStreams === 0) return "full";
  if (input.retentionDays !== null && input.retentionDays >= 2190) return "full";
  return "quiet";
}

/**
 * Whether to offer renewing a running year early: from the reminder (14 days before the end) on.
 * The new year starts where this one ends, so renewing early never loses days.
 */
export function archiveRenewEarly(state: ArchiveState, activeUntil: Date | null, now: Date = new Date()): boolean {
  return state === "active" && activeUntil !== null && activeUntil.getTime() - now.getTime() <= SEALED_ARCHIVE.reminderDays * DAY_MS;
}

/** "7 years", "400 days": how a retention period reads to a person. */
export function retentionPeriodText(days: number): string {
  const years = days / 365;
  return Number.isInteger(years) ? `${years} ${years === 1 ? "year" : "years"}` : `${days} days`;
}

/**
 * The customer's own reason for the archive, in their facts, said first in the full offer so it never
 * reads as a generic upsell (purchase memo rule 1: the work first). Null when there is no specific gap
 * to name; the offer then falls back to its general description.
 */
export function archiveGap(input: { retentionDays: number | null; stoppedBy: string; cutoff: string | null; enabledStreams: number }): string | null {
  if (input.retentionDays === null) return null;
  const period = retentionPeriodText(input.retentionDays);
  if (input.stoppedBy === "not_streamed" && input.enabledStreams === 0) {
    const before = input.cutoff ? ` from before ${input.cutoff.slice(0, 10)}` : "";
    return `Your workspace keeps audit history for ${period}. History${before} is due to be removed, but it stays in V19 until a copy exists outside V19, and no audit stream is sending one.`;
  }
  if (input.retentionDays >= 2190) return `Your workspace keeps audit history for ${period}. The archive keeps a locked copy outside your own systems for seven years, which nobody can shorten or delete.`;
  return null;
}

/** Owner-facing state line, in plain words. */
export function archiveStatusText(state: ArchiveState, activeUntil: Date | null): string {
  if (state === "active") return `Archiving new windows until ${activeUntil!.toISOString().slice(0, 10)}. Everything archived stays locked for seven years.`;
  if (state === "lapsed") return `The paid year ended ${activeUntil!.toISOString().slice(0, 10)}. Archived windows stay locked for their seven years; new windows aren't archived until you renew.`;
  return "Not archiving.";
}
