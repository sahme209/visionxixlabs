import { describe, expect, it } from "vitest";
import {
  checkLegalHoldInput, checkPurgeSignature, decideRetentionChange, DEFAULT_RETENTION_POLICY, effectiveRetention, holdCoversWindow,
  planRetention, signPurge, STREAM_COVERAGE_MARGIN_MS, windowStreamed, type RetentionPolicyState,
} from "../retentionKernel";
import { buildSeal, verifySeals, type SealableEvent } from "../sealKernel";

const DAY = 86_400_000;
const now = new Date("2026-12-05T12:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * DAY);
const policy = (retentionDays: number | null, extra: Partial<RetentionPolicyState> = {}): RetentionPolicyState => ({ ...DEFAULT_RETENTION_POLICY, retentionDays, requireStreamed: false, ...extra });
const seal = (sequence: number, fromDays: number, toDays: number, purgedAt: Date | null = null) => ({ sequence, fromCreatedAt: ago(fromDays), toCreatedAt: ago(toDays), purgedAt });
const KEY = "k".repeat(40);

describe("retention changes", () => {
  it("applies a longer period, or keep-everything, at once and cancels a pending shortening", () => {
    const pending = policy(730, { pendingRetentionDays: 365, pendingEffectiveAt: new Date(now.getTime() + 3 * DAY) });
    const r = decideRetentionChange(pending, { retentionDays: null }, now);
    expect(r).toMatchObject({ ok: true, applied: "now", next: { retentionDays: null, pendingRetentionDays: null } });
    expect(decideRetentionChange(policy(365), { retentionDays: 730 }, now)).toMatchObject({ ok: true, applied: "now", next: { retentionDays: 730 } });
  });
  it("makes a shorter period, or turning retention on, wait the 7-day cooling-off", () => {
    const r = decideRetentionChange(policy(null), { retentionDays: 365 }, now);
    expect(r).toMatchObject({ ok: true, applied: "after_cooling_off", next: { retentionDays: null, pendingRetentionDays: 365 } });
    if (r.ok) expect(r.next.pendingEffectiveAt!.getTime() - now.getTime()).toBe(7 * DAY);
    expect(decideRetentionChange(policy(3650), { retentionDays: 730 }, now)).toMatchObject({ applied: "after_cooling_off" });
  });
  it("does not restart the cooling-off when the same shorter period is saved again", () => {
    const at = new Date(now.getTime() + 2 * DAY);
    const p = policy(null, { pendingRetentionDays: 365, pendingEffectiveAt: at });
    expect(decideRetentionChange(p, { retentionDays: 365 }, now)).toMatchObject({ ok: true, applied: "unchanged", next: { pendingEffectiveAt: at } });
  });
  it("refuses periods outside 1 to 10 years", () => {
    for (const d of [30, 364, 3651, 400.5, "730"]) expect(decideRetentionChange(policy(null), { retentionDays: d }, now)).toEqual({ ok: false, error: "retention_days_invalid" });
  });
  it("applies a pending change once its date passes", () => {
    const p = policy(null, { pendingRetentionDays: 365, pendingEffectiveAt: ago(1) });
    expect(effectiveRetention(p, now)).toMatchObject({ retentionDays: 365, pendingRetentionDays: null });
    expect(planRetention({ policy: p, seals: [seal(1, 900, 800)], holds: [], now }).purge).toEqual([1]);
  });
});

describe("planning removals", () => {
  it("removes nothing when retention is off (the default)", () => {
    expect(planRetention({ policy: DEFAULT_RETENTION_POLICY, seals: [seal(1, 5000, 4000)], holds: [], now })).toMatchObject({ purge: [], stoppedBy: "retention_off" });
  });
  it("removes only whole windows that ended before the cutoff, oldest first", () => {
    const r = planRetention({ policy: policy(365), seals: [seal(2, 400, 364), seal(1, 500, 400)], holds: [], now });
    expect(r).toMatchObject({ purge: [1], stoppedBy: "not_old_enough" });
  });
  it("skips already removed windows and windows under a legal hold", () => {
    const holds = [{ fromDate: ago(480), toDate: ago(470) }];
    const r = planRetention({ policy: policy(365), seals: [seal(1, 600, 500, ago(1)), seal(2, 500, 450), seal(3, 450, 400)], holds, now });
    expect(r).toMatchObject({ purge: [3], held: [2], stoppedBy: "done" });
  });
  it("an open-ended hold keeps everything", () => {
    expect(planRetention({ policy: policy(365), seals: [seal(1, 600, 500)], holds: [{ fromDate: null, toDate: null }], now })).toMatchObject({ purge: [], held: [1] });
  });
  it("stops at the first window no audit stream has delivered", () => {
    const coverage = [{ from: ago(550), through: ago(420) }];
    const r = planRetention({ policy: policy(365, { requireStreamed: true }), seals: [seal(1, 540, 500), seal(2, 500, 430), seal(3, 430, 400)], holds: [], streamCoverage: coverage, now });
    expect(r).toMatchObject({ purge: [1, 2], stoppedBy: "not_streamed" });
    expect(planRetention({ policy: policy(365, { requireStreamed: true }), seals: [seal(1, 540, 500)], holds: [], streamCoverage: [], now }).stoppedBy).toBe("not_streamed");
  });
  it("counts a window kept in the sealed archive as a copy outside V19", () => {
    const coverage = [{ from: ago(550), through: ago(510) }];
    const args = { policy: policy(365, { requireStreamed: true }), seals: [seal(1, 540, 500), seal(2, 500, 430), seal(3, 430, 400)], holds: [], streamCoverage: coverage, now };
    expect(planRetention(args)).toMatchObject({ purge: [], stoppedBy: "not_streamed" });
    expect(planRetention({ ...args, archived: new Set([1, 2]) })).toMatchObject({ purge: [1, 2], stoppedBy: "not_streamed" });
    expect(planRetention({ ...args, archived: new Set([1, 2, 3]) })).toMatchObject({ purge: [1, 2, 3] });
  });
  it("uses the workspace's creation as the first window's start", () => {
    const first = { sequence: 1, fromCreatedAt: new Date(0), toCreatedAt: ago(500), purgedAt: null };
    expect(windowStreamed(first, [{ from: ago(600), through: ago(400) }])).toBe(false);
    expect(windowStreamed(first, [{ from: ago(600), through: ago(400) }], ago(590))).toBe(true);
  });
  it("leaves a margin between a stream's cursor and the window end", () => {
    const w = { fromCreatedAt: ago(500), toCreatedAt: ago(450) };
    expect(windowStreamed(w, [{ from: ago(600), through: new Date(w.toCreatedAt.getTime() + STREAM_COVERAGE_MARGIN_MS - 1) }])).toBe(false);
    expect(windowStreamed(w, [{ from: ago(600), through: new Date(w.toCreatedAt.getTime() + STREAM_COVERAGE_MARGIN_MS) }])).toBe(true);
  });
  it("removes in batches", () => {
    const seals = Array.from({ length: 30 }, (_, i) => seal(i + 1, 1000 - i * 10, 990 - i * 10));
    expect(planRetention({ policy: policy(365), seals, holds: [], now, maxWindows: 20 })).toMatchObject({ stoppedBy: "batch_limit" });
  });
});

describe("legal holds", () => {
  it("needs a name and reason and valid dates", () => {
    expect(checkLegalHoldInput({ reason: "x" })).toEqual({ ok: false, error: "hold_name_required" });
    expect(checkLegalHoldInput({ name: "x" })).toEqual({ ok: false, error: "hold_reason_required" });
    expect(checkLegalHoldInput({ name: "x", reason: "y", fromDate: "2026-02-01", toDate: "2026-01-01" })).toEqual({ ok: false, error: "hold_dates_invalid" });
    expect(checkLegalHoldInput({ name: "x", reason: "y", fromDate: "nope" })).toEqual({ ok: false, error: "hold_dates_invalid" });
    expect(checkLegalHoldInput({ name: " Smith v. Acme ", reason: "litigation", matter: "", fromDate: "2025-01-01" })).toMatchObject({ ok: true, value: { name: "Smith v. Acme", matter: null, toDate: null } });
  });
  it("covers any window that overlaps its range", () => {
    const w = { fromCreatedAt: new Date("2025-01-10"), toCreatedAt: new Date("2025-01-20") };
    expect(holdCoversWindow({ fromDate: new Date("2025-01-20"), toDate: null }, w)).toBe(true);
    expect(holdCoversWindow({ fromDate: null, toDate: new Date("2025-01-10") }, w)).toBe(false);
    expect(holdCoversWindow({ fromDate: new Date("2025-01-21"), toDate: null }, w)).toBe(false);
  });
});

describe("signed purge markers keep the seal chain verifying", () => {
  const ev = (id: string, at: Date): SealableEvent => ({ id, kind: "deploy", subjectKind: "env", subjectId: "prod", outcome: "ok", summary: "x", actorUserId: "u", correlationId: null, detailJson: null, createdAt: at });
  const s1 = buildSeal({ organizationId: "o", previous: null, toCreatedAt: ago(400), events: [ev("a", ago(450))], records: [], genesisFrom: new Date(0) });
  const s2 = buildSeal({ organizationId: "o", previous: s1, toCreatedAt: ago(10), events: [ev("b", ago(20))], records: [], genesisFrom: new Date(0) });
  it("a purged, empty window verifies as purged and the chain stays intact", () => {
    const purged = { ...s1, purgedAt: now, purgeSignature: signPurge(s1.sealHash, now, KEY) };
    const r = verifySeals([purged, s2], (s) => (s.sequence === 2 ? [ev("b", ago(20))] : []));
    expect(r.intact).toBe(true);
    expect(r.verdicts[0]).toEqual({ sequence: 1, status: "purged" });
    expect(checkPurgeSignature(purged, KEY)).toBe("valid");
  });
  it("an event inserted into a purged window afterwards is caught", () => {
    const purged = { ...s1, purgedAt: now, purgeSignature: signPurge(s1.sealHash, now, KEY) };
    const r = verifySeals([purged, s2], (s) => (s.sequence === 2 ? [ev("b", ago(20))] : [ev("forged", ago(420))]));
    expect(r.verdicts[0]).toMatchObject({ status: "events_changed", expectedCount: 0, actualCount: 1 });
  });
  it("a purge marker without the signing key's signature is not valid", () => {
    expect(checkPurgeSignature({ ...s1, purgedAt: now, purgeSignature: null }, KEY)).toBe("unsigned");
    expect(checkPurgeSignature({ ...s1, purgedAt: now, purgeSignature: signPurge(s1.sealHash, now, "x".repeat(40)) }, KEY)).toBe("invalid");
    expect(checkPurgeSignature({ ...s1, purgedAt: new Date(now.getTime() + 1), purgeSignature: signPurge(s1.sealHash, now, KEY) }, KEY)).toBe("invalid");
  });
});
