import { describe, expect, it } from "vitest";
import { AUDITOR_ROOM } from "@/lib/billing/paidAddOns";
import { isRegulatorFramework } from "../regulatorPack";
import {
  auditorRoomPreview, auditorRoomState, auditorRoomToken, neverOpenedRefund, NEVER_OPENED_REFUND_DAYS_AFTER_END, PREVIEW_ROWS, closingDigest, drawSample, parseSampleSize, parseSeed, roomExpiresAt, sampleCsv,
  samplePopulation, validateAuditorRoomInput, verifyAuditorRoomToken, type SampleItem,
} from "../auditorRoom";

const SECRET = "test-secret-at-least-16-chars";
const now = new Date("2026-12-05T12:00:00Z");
const paidAt = new Date("2026-12-01T00:00:00Z");
const paid = { status: "paid", appliedAt: paidAt, refundedAmountCents: 0 };

describe("auditor room state", () => {
  it("opens only once paid, for the open period, and closes on refund, owner close or failure", () => {
    expect(auditorRoomState({ closedAt: null }, null, now)).toBe("awaiting_payment");
    expect(auditorRoomState({ closedAt: null }, { status: "pending", appliedAt: null, refundedAmountCents: 0 }, now)).toBe("awaiting_payment");
    expect(auditorRoomState({ closedAt: null }, paid, now)).toBe("open");
    expect(auditorRoomState({ closedAt: now }, paid, now)).toBe("closed");
    expect(auditorRoomState({ closedAt: null }, { ...paid, status: "partially_refunded", refundedAmountCents: 100 }, now)).toBe("refunded");
    expect(auditorRoomState({ closedAt: null }, { status: "failed", appliedAt: null, refundedAmountCents: 0 }, now)).toBe("payment_failed");
    const end = roomExpiresAt(paid)!;
    expect(end.getTime() - paidAt.getTime()).toBe(AUDITOR_ROOM.openDays * 86_400_000);
    expect(auditorRoomState({ closedAt: null }, paid, new Date(end.getTime() - 1))).toBe("open");
    expect(auditorRoomState({ closedAt: null }, paid, end)).toBe("expired");
  });
});

describe("auditor room link", () => {
  it("round-trips and refuses a forged, altered or foreign token", () => {
    const token = auditorRoomToken("cmroom1234567", SECRET);
    expect(verifyAuditorRoomToken(token, SECRET)).toBe("cmroom1234567");
    expect(verifyAuditorRoomToken(token, "another-secret-of-16-chars")).toBeNull();
    expect(verifyAuditorRoomToken(token.replace("cmroom1234567", "cmroom7654321"), SECRET)).toBeNull();
    expect(verifyAuditorRoomToken(`${token}x`, SECRET)).toBeNull();
    expect(verifyAuditorRoomToken("not-a-token", SECRET)).toBeNull();
    expect(verifyAuditorRoomToken("../etc.abc", SECRET)).toBeNull();
  });
});

describe("auditor room input", () => {
  const ok = { framework: "sox", from: "2026-01-01", to: "2026-12-31", auditorLabel: "  Smith & Co.  LLP " };
  it("accepts a framework, a started period up to 15 months and an auditor name", () => {
    const r = validateAuditorRoomInput(ok, isRegulatorFramework, now);
    expect(r.ok && r.value.auditorLabel).toBe("Smith & Co. LLP");
  });
  it("refuses bad input with a reason", () => {
    expect(validateAuditorRoomInput({ ...ok, framework: "gdpr" }, isRegulatorFramework, now)).toEqual({ ok: false, error: "framework_invalid" });
    expect(validateAuditorRoomInput({ ...ok, from: "2027-01-01", to: "2027-02-01" }, isRegulatorFramework, now)).toEqual({ ok: false, error: "period_invalid" });
    expect(validateAuditorRoomInput({ ...ok, from: "2026-12-31", to: "2026-01-01" }, isRegulatorFramework, now)).toEqual({ ok: false, error: "period_invalid" });
    expect(validateAuditorRoomInput({ ...ok, from: "2024-01-01" }, isRegulatorFramework, now)).toEqual({ ok: false, error: "period_too_long" });
    expect(validateAuditorRoomInput({ ...ok, auditorLabel: "<script>" }, isRegulatorFramework, now)).toEqual({ ok: false, error: "auditor_label_invalid" });
  });
});

describe("sampling", () => {
  const items: SampleItem[] = Array.from({ length: 40 }, (_, i) => ({ ref: `deployment:d${i}`, kind: "deployment", date: `2026-03-${String((i % 28) + 1).padStart(2, "0")}`, what: "acme/api", environment: "production", requestedBy: "a@x", approvedBy: "b@x", review: "pr", checks: "passed", changeTicket: "", outcome: "success", rollback: "", exceptions: [] }));
  it("is reproducible for the same seed and size, and differs for another seed", () => {
    const a = drawSample(items, 10, "fy26-q1").map((i) => i.ref);
    expect(drawSample([...items].reverse(), 10, "fy26-q1").map((i) => i.ref)).toEqual(a);
    expect(new Set(a).size).toBe(10);
    expect(drawSample(items, 10, "fy26-q2").map((i) => i.ref)).not.toEqual(a);
  });
  it("never draws more than the population or the maximum", () => {
    expect(drawSample(items, 500, "s")).toHaveLength(40);
    expect(parseSampleSize("9999")).toBe(AUDITOR_ROOM.maxSampleSize);
    expect(parseSampleSize("0")).toBe(1);
    expect(parseSampleSize(null)).toBe(AUDITOR_ROOM.defaultSampleSize);
    expect(parseSeed("bad seed!", "r1")).toBe("room-r1");
    expect(parseSeed("FY26-Q1", "r1")).toBe("FY26-Q1");
  });
  it("builds the population from production changes only and neutralises formulas in CSV", () => {
    const pop = samplePopulation(
      { rows: [{ id: "e1", date: "2026-03-01", repository: "acme/api", environment: "prod", production: true, commit: "abcdef1234567890", ref: "main", triggeredBy: "a@x", source: "desktop", branchPolicy: "enforced", reviewEvidence: "pr", checks: "passed", emergencyBypass: false, bypassUsedBy: "", bypassApprovedBy: "", changeTicket: "=HYPERLINK()", approvedBy: "b@x", outcome: "success", rollback: "", exceptions: [] },
        { id: "e2", date: "2026-03-02", repository: "acme/api", environment: "staging", production: false, commit: "x", ref: "main", triggeredBy: "a@x", source: "desktop", branchPolicy: "none", reviewEvidence: "", checks: "none_required", emergencyBypass: false, bypassUsedBy: "", bypassApprovedBy: "", changeTicket: "", approvedBy: "", outcome: "success", rollback: "", exceptions: [] }] },
      { governedChanges: [{ id: "g1", date: "2026-03-03", environment: "prod", production: true, kind: "config", target: "flags", risk: "low", status: "applied", emergency: false, approved: true, changeTicket: null, hasRollbackPlan: true, requestedBy: "c@x" }], agentRequests: [] },
    );
    expect(pop.map((p) => p.ref)).toEqual(["deployment:e1", "change:g1"]);
    const csv = sampleCsv(pop, { framework: "SOX", from: "2026-01-01", to: "2026-12-31", seed: "s", packDigest: "d" });
    expect(csv).toContain("'=HYPERLINK()");
  });
  it("gives a stable closing digest", () => {
    const base = { roomId: "r", framework: "sox", periodFrom: "a", periodTo: "b", views: 3, packDigests: ["x", "y"], closedAt: "c", reason: "closed_by_owner" };
    expect(closingDigest(base)).toBe(closingDigest({ ...base, packDigests: ["y", "x", "x"] }));
    expect(closingDigest(base)).not.toBe(closingDigest({ ...base, views: 4 }));
  });
});

describe("never-opened refund", () => {
  const bought = { ...paid, pricePaidCents: AUDITOR_ROOM.priceCents };
  it("gives the full price back while the auditor has not opened the room", () => {
    const r = neverOpenedRefund({ viewCount: 0 }, bought, now);
    expect(r).toMatchObject({ ok: true, amountCents: AUDITOR_ROOM.priceCents });
    if (r.ok) expect(r.until.getTime()).toBe(roomExpiresAt(paid)!.getTime() + NEVER_OPENED_REFUND_DAYS_AFTER_END * 86_400_000);
  });
  it("refuses once opened, after the window, when unpaid or already refunded", () => {
    expect(neverOpenedRefund({ viewCount: 1 }, bought, now)).toEqual({ ok: false, reason: "opened" });
    const late = new Date(roomExpiresAt(paid)!.getTime() + NEVER_OPENED_REFUND_DAYS_AFTER_END * 86_400_000);
    expect(neverOpenedRefund({ viewCount: 0 }, bought, late)).toEqual({ ok: false, reason: "window_passed" });
    expect(neverOpenedRefund({ viewCount: 0 }, null, now)).toEqual({ ok: false, reason: "not_paid" });
    expect(neverOpenedRefund({ viewCount: 0 }, { ...bought, status: "pending", appliedAt: null }, now)).toEqual({ ok: false, reason: "not_paid" });
    expect(neverOpenedRefund({ viewCount: 0 }, { ...bought, status: "refunded", refundedAmountCents: AUDITOR_ROOM.priceCents }, now)).toEqual({ ok: false, reason: "already_refunded" });
  });
  it("still applies after the owner closed the room unopened, and shows a refunded room as refunded", () => {
    expect(neverOpenedRefund({ viewCount: 0 }, bought, now).ok).toBe(true);
    expect(auditorRoomState({ closedAt: now, closedReason: "refunded" }, paid, now)).toBe("refunded");
    expect(auditorRoomState({ closedAt: now, closedReason: "closed_by_owner" }, paid, now)).toBe("closed");
  });
});

describe("free preview before paying", () => {
  const item = (ref: string, kind: SampleItem["kind"], exceptions: string[] = []): SampleItem => ({ ref, kind, date: "2026-11-02", what: ref, environment: "production", requestedBy: "a", approvedBy: "b", review: "", checks: "", changeTicket: "", outcome: "succeeded", rollback: "", exceptions });
  it("counts what the auditor could sample and shows a few rows", () => {
    const population = [item("d1", "deployment"), item("d2", "deployment", ["no approval"]), item("g1", "governed_change"), item("a1", "agent_action"), item("d3", "deployment")];
    const p = auditorRoomPreview(population, "preview");
    expect(p.population).toBe(5);
    expect(p.byKind).toEqual({ deployment: 3, governed_change: 1, agent_action: 1 });
    expect(p.withExceptions).toBe(1);
    expect(p.rows).toHaveLength(PREVIEW_ROWS);
    expect(auditorRoomPreview(population, "preview").rows).toEqual(p.rows);
  });
  it("says there is nothing to sample rather than inventing rows", () => {
    expect(auditorRoomPreview([], "preview")).toMatchObject({ population: 0, rows: [] });
  });
});
