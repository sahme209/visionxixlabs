/**
 * Audit retention and legal hold kernel. Pure and deterministic.
 *
 * Audit history is kept forever unless a workspace owner sets a retention period. When one is set,
 * old history is removed only in whole sealed windows, oldest first, and only when:
 *   - the window ended before the retention cutoff (now minus the retention period),
 *   - no active legal hold overlaps the window,
 *   - every enabled audit stream has already delivered past the window (when the policy asks), and
 *   - the window still verifies intact (checked by the service before it deletes anything).
 * The seal itself is never deleted. It is marked purged with a signature over its seal hash, so the
 * hash chain and every later seal keep verifying, and a verifier can tell a purged window from a
 * window whose events were deleted by someone without the signing key.
 *
 * Shortening retention (or turning it on) waits RETENTION_COOLING_OFF_DAYS before it takes effect,
 * so a compromised owner account can't quietly wipe history the same day. Lengthening applies now.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { signingKeyId } from "./sealKernel";

import { LEGAL_HOLD_NAME_MAX, LEGAL_HOLD_TEXT_MAX, RETENTION_COOLING_OFF_DAYS, RETENTION_MAX_DAYS, RETENTION_MAX_WINDOWS_PER_RUN, RETENTION_MIN_DAYS } from "./retentionShared";
export * from "./retentionShared";
const DAY_MS = 86_400_000;

export interface RetentionPolicyState {
  /** Days of audit history kept; null keeps everything (the default). */
  retentionDays: number | null;
  /** A shorter period waiting out its cooling-off; applies at pendingEffectiveAt. */
  pendingRetentionDays: number | null;
  pendingEffectiveAt: Date | null;
  /** Only remove a window once every enabled audit stream has delivered past it. */
  requireStreamed: boolean;
}

export const DEFAULT_RETENTION_POLICY: RetentionPolicyState = { retentionDays: null, pendingRetentionDays: null, pendingEffectiveAt: null, requireStreamed: true };

/** The retention period in force at `now`, applying a pending change once its cooling-off is over. */
export function effectiveRetention(p: RetentionPolicyState, now: Date): RetentionPolicyState {
  if (p.pendingRetentionDays !== null && p.pendingEffectiveAt && p.pendingEffectiveAt.getTime() <= now.getTime()) {
    return { ...p, retentionDays: p.pendingRetentionDays, pendingRetentionDays: null, pendingEffectiveAt: null };
  }
  return p;
}

export type RetentionChange =
  | { ok: true; next: RetentionPolicyState; applied: "now" | "after_cooling_off" | "unchanged" }
  | { ok: false; error: "retention_days_invalid" | "require_streamed_invalid" };

/**
 * Decides how a requested change applies. `retentionDays` null means keep forever.
 * Longer (or forever) applies now and cancels any pending shortening; shorter waits the cooling-off.
 */
export function decideRetentionChange(current: RetentionPolicyState, input: { retentionDays: unknown; requireStreamed?: unknown }, now: Date): RetentionChange {
  const days = input.retentionDays;
  if (days !== null && (typeof days !== "number" || !Number.isInteger(days) || days < RETENTION_MIN_DAYS || days > RETENTION_MAX_DAYS)) return { ok: false, error: "retention_days_invalid" };
  if (input.requireStreamed !== undefined && typeof input.requireStreamed !== "boolean") return { ok: false, error: "require_streamed_invalid" };
  const base = effectiveRetention(current, now);
  const requireStreamed = input.requireStreamed === undefined ? base.requireStreamed : input.requireStreamed;
  const target = days as number | null;
  const longerOrEqual = target === null || (base.retentionDays !== null && target >= base.retentionDays);
  if (longerOrEqual) {
    const unchanged = target === base.retentionDays && base.pendingRetentionDays === null && requireStreamed === base.requireStreamed;
    return { ok: true, next: { retentionDays: target, pendingRetentionDays: null, pendingEffectiveAt: null, requireStreamed }, applied: unchanged ? "unchanged" : "now" };
  }
  if (base.pendingRetentionDays === target) return { ok: true, next: { ...base, requireStreamed }, applied: requireStreamed === base.requireStreamed ? "unchanged" : "now" };
  return { ok: true, next: { ...base, requireStreamed, pendingRetentionDays: target, pendingEffectiveAt: new Date(now.getTime() + RETENTION_COOLING_OFF_DAYS * DAY_MS) }, applied: "after_cooling_off" };
}

export interface HoldRange { fromDate: Date | null; toDate: Date | null }

export type HoldInput =
  | { ok: true; value: { name: string; reason: string; matter: string | null; fromDate: Date | null; toDate: Date | null } }
  | { ok: false; error: "hold_name_required" | "hold_reason_required" | "hold_text_too_long" | "hold_dates_invalid" };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const date = (v: unknown): Date | null | "invalid" => {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") return "invalid";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "invalid" : d;
};

export function checkLegalHoldInput(input: Record<string, unknown>): HoldInput {
  const name = text(input.name), reason = text(input.reason), matter = text(input.matter);
  if (!name) return { ok: false, error: "hold_name_required" };
  if (!reason) return { ok: false, error: "hold_reason_required" };
  if (name.length > LEGAL_HOLD_NAME_MAX || reason.length > LEGAL_HOLD_TEXT_MAX || matter.length > LEGAL_HOLD_NAME_MAX) return { ok: false, error: "hold_text_too_long" };
  const fromDate = date(input.fromDate), toDate = date(input.toDate);
  if (fromDate === "invalid" || toDate === "invalid" || (fromDate && toDate && fromDate.getTime() >= toDate.getTime())) return { ok: false, error: "hold_dates_invalid" };
  return { ok: true, value: { name, reason, matter: matter || null, fromDate, toDate } };
}

/** A hold covers the window (from, to] when their time ranges overlap; open ends cover everything. */
export function holdCoversWindow(h: HoldRange, w: { fromCreatedAt: Date; toCreatedAt: Date }): boolean {
  return (h.fromDate === null || h.fromDate.getTime() <= w.toCreatedAt.getTime()) && (h.toDate === null || h.toDate.getTime() > w.fromCreatedAt.getTime());
}

export interface PlannableSeal { sequence: number; fromCreatedAt: Date; toCreatedAt: Date; purgedAt?: Date | null }

export type RetentionStop = "retention_off" | "done" | "not_old_enough" | "not_streamed" | "batch_limit";

export interface RetentionPlan {
  cutoff: Date | null;
  /** Seal sequences to remove, oldest first. */
  purge: number[];
  /** Old-enough windows kept because a legal hold covers them. */
  held: number[];
  stoppedBy: RetentionStop;
}

/** What one enabled audit stream has delivered: everything from `from` through `through`. */
export interface StreamCoverage { from: Date; through: Date }
/** Audit streams order by occurredAt and seals by createdAt; allow for the small gap between them. */
export const STREAM_COVERAGE_MARGIN_MS = 60 * 60 * 1000;

/** True when at least one stream has delivered the whole window, so a copy exists outside V19. */
export function windowStreamed(w: { fromCreatedAt: Date; toCreatedAt: Date }, coverage: readonly StreamCoverage[], historyStart?: Date): boolean {
  const from = Math.max(w.fromCreatedAt.getTime(), historyStart?.getTime() ?? 0);
  return coverage.some((c) => c.from.getTime() <= from && w.toCreatedAt.getTime() <= c.through.getTime() - STREAM_COVERAGE_MARGIN_MS);
}

/**
 * Plans which sealed windows to remove now, oldest first. `streamCoverage` is what each enabled audit
 * stream has delivered; undefined when the policy doesn't require streaming. `historyStart` (when the
 * workspace was created) stands in for the first window's open start. `archived` lists the windows
 * already in the sealed archive, which count as delivered.
 */
export function planRetention(input: { policy: RetentionPolicyState; seals: readonly PlannableSeal[]; holds: readonly HoldRange[]; streamCoverage?: readonly StreamCoverage[]; archived?: ReadonlySet<number>; historyStart?: Date; now: Date; maxWindows?: number }): RetentionPlan {
  const policy = effectiveRetention(input.policy, input.now);
  if (policy.retentionDays === null) return { cutoff: null, purge: [], held: [], stoppedBy: "retention_off" };
  const cutoff = new Date(input.now.getTime() - policy.retentionDays * DAY_MS);
  const max = input.maxWindows ?? RETENTION_MAX_WINDOWS_PER_RUN;
  const purge: number[] = [], held: number[] = [];
  for (const s of [...input.seals].sort((a, b) => a.sequence - b.sequence)) {
    if (s.purgedAt) continue;
    if (s.toCreatedAt.getTime() > cutoff.getTime()) return { cutoff, purge, held, stoppedBy: "not_old_enough" };
    if (input.holds.some((h) => holdCoversWindow(h, s))) { held.push(s.sequence); continue; }
    // A window in V19's sealed archive (write-once, locked seven years) is also a copy outside V19.
    if (input.streamCoverage && !input.archived?.has(s.sequence) && !windowStreamed(s, input.streamCoverage, input.historyStart)) return { cutoff, purge, held, stoppedBy: "not_streamed" };
    if (purge.length >= max) return { cutoff, purge, held, stoppedBy: "batch_limit" };
    purge.push(s.sequence);
  }
  return { cutoff, purge, held, stoppedBy: "done" };
}

const purgeMessage = (sealHash: string, purgedAt: Date) => `axiom-audit-seal-purge-v1:${sealHash}:${purgedAt.toISOString()}`;

/** Signs a purge marker with the audit signing key, so only the application can mark a window purged. */
export function signPurge(sealHash: string, purgedAt: Date, key: string): string {
  return createHmac("sha256", key).update(purgeMessage(sealHash, purgedAt)).digest("hex");
}

export type PurgeVerdict = "valid" | "invalid" | "unsigned" | "key_unavailable" | "other_key";

export function checkPurgeSignature(seal: { sealHash: string; purgedAt?: Date | null; purgeSignature?: string | null; signatureKeyId?: string | null }, key: string | null | undefined): PurgeVerdict {
  if (!seal.purgedAt || !seal.purgeSignature) return "unsigned";
  if (!key) return "key_unavailable";
  if (seal.signatureKeyId && seal.signatureKeyId !== signingKeyId(key)) return "other_key";
  const expected = Buffer.from(signPurge(seal.sealHash, seal.purgedAt, key), "hex");
  const actual = Buffer.from(seal.purgeSignature, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? "valid" : "invalid";
}
