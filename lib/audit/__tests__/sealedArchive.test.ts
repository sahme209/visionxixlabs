import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildSeal, type SealableEvent, type SealableRecord } from "../sealKernel";
import {
  archiveGap, archiveObjectKey, archiveOffer, archivePeriods, archiveRenewEarly, archiveStatus, archiveStatusText, buildArchiveBundle, planArchive, retainUntil,
  SEALED_ARCHIVE, sealedArchiveLive, sealedArchiveOpenTo, sealedArchiveWaitReason, verifyArchiveBundle,
} from "../sealedArchive";
import { findAddOn, findAddOnsForPlan, isOfferedAddOn } from "@/lib/billing/addOnCatalog";
import { offeredPaidAddOns, SEALED_ARCHIVE_BUTTON, usdWhole } from "@/lib/billing/paidAddOns";
import { findPlan } from "@/lib/billing/planRegistry";

const DAY = 86_400_000;
const d = (iso: string) => new Date(iso);
const paid = (at: string, refunded = 0) => ({ status: "paid", appliedAt: d(at), refundedAmountCents: refunded });
const t = (m: number) => new Date(Date.UTC(2026, 10, 9, 0, m));
const ev = (id: string, minute: number): SealableEvent => ({ id, kind: "release.transition", subjectKind: "release", subjectId: "r1", outcome: "ok", summary: `event ${id}`, actorUserId: "u1", correlationId: null, detailJson: { b: 2, a: 1 }, createdAt: t(minute) });
const rec = (id: string, minute: number): SealableRecord => ({ id, actorUserId: "u1", actorKind: "user", action: "auditor_room.viewed", outcome: "success", entityRef: "x", correlationId: "c", source: "web", occurredAt: t(minute), detail: { k: 1 }, errorCode: null, createdAt: t(minute) });

describe("sealed archive switch and catalog", () => {
  it("is off unless both paid add-ons and its own switch are on", () => {
    expect(sealedArchiveLive({})).toBe(false);
    expect(sealedArchiveLive({ V19_PAID_ADDONS: "on" })).toBe(false);
    expect(sealedArchiveLive({ V19_SEALED_ARCHIVE: "on" })).toBe(false);
    expect(sealedArchiveLive({ V19_PAID_ADDONS: "on", V19_SEALED_ARCHIVE: "on" }, new Date("2026-12-21T00:00:00Z"))).toBe(true);
    // AWS is announced as a subprocessor from 2026-12-21: no new purchase before that day.
    expect(sealedArchiveLive({ V19_PAID_ADDONS: "on", V19_SEALED_ARCHIVE: "on" }, new Date("2026-12-20T23:59:59Z"))).toBe(false);
    expect(offeredPaidAddOns({ V19_PAID_ADDONS: "on" }).some((a) => a.key === "sealed_archive")).toBe(false);
    expect(offeredPaidAddOns({ V19_PAID_ADDONS: "on", V19_SEALED_ARCHIVE: "on" }, new Date("2026-12-21T00:00:00Z")).some((a) => a.key === "sealed_archive")).toBe(true);
    expect(offeredPaidAddOns({ V19_PAID_ADDONS: "on", V19_SEALED_ARCHIVE: "on" }, new Date("2026-12-07T12:00:00Z")).some((a) => a.key === "sealed_archive")).toBe(false);
  });
  it("shows the same price on the button, in the catalog and in the kernel, and is never a credit pack", () => {
    expect(SEALED_ARCHIVE_BUTTON).toBe(`Start the sealed archive, ${usdWhole(SEALED_ARCHIVE.priceCents)} for 12 months`);
    const addOn = findAddOn(SEALED_ARCHIVE.sku)!;
    expect(addOn).toMatchObject({ category: "services", priceCents: SEALED_ARCHIVE.priceCents, deliveredAICreditsCents: 0 });
    expect(isOfferedAddOn(addOn)).toBe(false);
    expect(findAddOnsForPlan(findPlan("business")).some((a) => a.sku === SEALED_ARCHIVE.sku)).toBe(false);
  });
  it("cannot be bought while switched off (the route checks the switch before recording anything)", () => {
    const route = readFileSync("app/api/control/audit/sealed-archive/route.ts", "utf8");
    const post = route.slice(route.indexOf("export async function POST"));
    expect(post.indexOf("sealedArchiveOpenTo(archiveState)")).toBeGreaterThan(0);
    expect(post.indexOf("sealedArchiveOpenTo(archiveState)")).toBeLessThan(post.indexOf("createSealedArchiveIntent("));
  });
  it("waits for AWS's subprocessor notice for new workspaces, but lets existing ones renew", () => {
    const on = { V19_PAID_ADDONS: "on", V19_SEALED_ARCHIVE: "on" };
    const during = new Date("2026-12-10T00:00:00Z"), after = new Date("2026-12-21T00:00:00Z");
    expect(sealedArchiveOpenTo("not_started", on, during)).toBe(false);
    expect(sealedArchiveOpenTo("active", on, during)).toBe(true);
    expect(sealedArchiveOpenTo("lapsed", on, during)).toBe(true);
    expect(sealedArchiveOpenTo("not_started", on, after)).toBe(true);
    expect(sealedArchiveOpenTo("active", {}, during)).toBe(false);
    expect(sealedArchiveWaitReason("not_started", on, during)).toBe("New customers can start the sealed archive from December 21, 2026, 14 days after we announced Amazon Web Services as a subprocessor. Existing customers can renew as usual.");
    expect(sealedArchiveWaitReason("active", on, during)).toBeNull();
    expect(sealedArchiveWaitReason("not_started", {}, during)).toBeNull();
    expect(sealedArchiveWaitReason("not_started", on, after)).toBeNull();
  });
  it("runs every hour after the seal run", () => {
    const crons = JSON.parse(readFileSync("vercel.json", "utf8")).crons as Array<{ path: string; schedule: string }>;
    expect(crons.find((c) => c.path === "/api/cron/sealed-archive")?.schedule).toBe("50 * * * *");
    expect(crons.find((c) => c.path === "/api/cron/seal-audit")?.schedule).toBe("40 * * * *");
  });
});

describe("paid years", () => {
  it("counts only paid, unrefunded years and stacks early renewals back to back", () => {
    const p = archivePeriods([paid("2026-01-01T00:00:00Z"), paid("2026-11-01T00:00:00Z"), paid("2026-06-01T00:00:00Z", 100), { status: "pending", appliedAt: null, refundedAmountCents: 0 }]);
    expect(p).toHaveLength(2);
    expect(p[1].from.getTime()).toBe(p[0].to.getTime());
    expect(p[1].to.getTime() - p[1].from.getTime()).toBe(365 * DAY);
  });
  it("is active through the whole run of years, then lapsed", () => {
    const buys = [paid("2026-01-01T00:00:00Z"), paid("2026-11-01T00:00:00Z")];
    const s = archiveStatus(buys, d("2026-06-01T00:00:00Z"));
    expect(s.state).toBe("active");
    expect(s.activeUntil!.getTime()).toBe(d("2026-01-01T00:00:00Z").getTime() + 730 * DAY);
    expect(archiveStatus(buys, new Date(d("2026-01-01T00:00:00Z").getTime() + 731 * DAY)).state).toBe("lapsed");
    expect(archiveStatus([], d("2026-06-01T00:00:00Z"))).toEqual({ state: "not_started", activeUntil: null });
  });
  it("says plainly what happens when the year ends", () => {
    expect(archiveStatusText("lapsed", d("2027-01-01T00:00:00Z"))).toMatch(/stay locked for their seven years/);
    expect(archiveStatusText("active", d("2027-01-01T00:00:00Z"))).toMatch(/until 2027-01-01/);
  });
});

describe("locks and keys", () => {
  it("locks seven years after the window ends, never in the past", () => {
    expect(retainUntil(d("2026-12-01T00:00:00Z"), d("2026-12-06T00:00:00Z")).toISOString()).toBe("2033-12-01T00:00:00.000Z");
    const now = d("2034-01-01T00:00:00Z");
    expect(retainUntil(d("2026-12-01T00:00:00Z"), now).getTime()).toBe(now.getTime() + DAY);
  });
  it("names one object per window and refuses anything that could escape the folder", () => {
    const h = "a".repeat(64);
    expect(archiveObjectKey("org_1", 7, h)).toBe(`v19-archive/org_1/seal-0000000007-${"a".repeat(16)}.json.gz`);
    expect(() => archiveObjectKey("../x", 1, h)).toThrow();
    expect(() => archiveObjectKey("org", 0, h)).toThrow();
    expect(() => archiveObjectKey("org", 1, "zz")).toThrow();
  });
});

describe("what to archive", () => {
  const seals = [1, 2, 3, 4].map((sequence) => ({ sequence, purgedAt: sequence === 1 ? d("2026-01-01T00:00:00Z") : null, createdAt: d("2026-01-01T00:00:00Z") }));
  it("archives nothing unless a paid year is running", () => {
    expect(planArchive({ state: "lapsed", seals, archived: new Set() }).archive).toEqual([]);
    expect(planArchive({ state: "not_started", seals, archived: new Set() }).archive).toEqual([]);
  });
  it("backfills older windows, oldest first, skipping archived and already removed ones, within the per-run cap", () => {
    expect(planArchive({ state: "active", seals, archived: new Set([3]) })).toEqual({ archive: [2, 4], alreadyRemoved: 1 });
    expect(planArchive({ state: "active", seals, archived: new Set(), max: 1 }).archive).toEqual([2]);
  });
});

describe("bundles", () => {
  const events = [ev("e1", 1), ev("e2", 2)];
  const records = [rec("r1", 3)];
  const seal = buildSeal({ organizationId: "org", previous: null, toCreatedAt: t(10), events, records, genesisFrom: new Date(0) });
  it("builds a bundle that verifies offline", () => {
    const b = buildArchiveBundle(seal, events, records, t(20));
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyArchiveBundle(b.body)).toEqual({ ok: true, sequence: 1, sealHash: seal.sealHash, events: 2, records: 1 });
  });
  it("refuses a window that no longer matches its seal", () => {
    expect(buildArchiveBundle(seal, [ev("e1", 1)], records, t(20))).toEqual({ ok: false, error: "events_changed" });
    expect(buildArchiveBundle(seal, [ev("e1", 1), { ...ev("e2", 2), summary: "edited" }], records, t(20))).toEqual({ ok: false, error: "events_changed" });
    expect(buildArchiveBundle(seal, events, [], t(20))).toEqual({ ok: false, error: "records_changed" });
    expect(buildArchiveBundle({ ...seal, eventCount: 3 }, events, records, t(20))).toEqual({ ok: false, error: "seal_hash_mismatch" });
  });
  it("catches a bundle edited after download", () => {
    const b = buildArchiveBundle(seal, events, records, t(20));
    if (!b.ok) throw new Error("bundle");
    expect(verifyArchiveBundle(b.body.replace("event e2", "event eX")).ok).toBe(false);
    expect(verifyArchiveBundle("nope")).toEqual({ ok: false, error: "not_json" });
  });
});

describe("when to offer it", () => {
  const base = { live: true, state: "not_started" as const, retentionDays: 365, stoppedBy: "done", enabledStreams: 0 };
  it("offers in full only at the moment of need", () => {
    expect(archiveOffer({ ...base, stoppedBy: "not_streamed" })).toBe("full");
    expect(archiveOffer({ ...base, retentionDays: 2555 })).toBe("full");
    expect(archiveOffer({ ...base, stoppedBy: "not_streamed", enabledStreams: 1 })).toBe("quiet");
    expect(archiveOffer(base)).toBe("quiet");
  });
  it("offers nothing when switched off or already running", () => {
    expect(archiveOffer({ ...base, live: false, stoppedBy: "not_streamed" })).toBe("none");
    expect(archiveOffer({ ...base, state: "active", stoppedBy: "not_streamed" })).toBe("none");
  });  it("names the workspace's own gap first, in its own facts", () => {
    expect(archiveGap({ retentionDays: 365, stoppedBy: "not_streamed", cutoff: "2025-12-07T00:00:00.000Z", enabledStreams: 0 }))
      .toBe("Your workspace keeps audit history for 1 year. History from before 2025-12-07 is due to be removed, but it stays in V19 until a copy exists outside V19, and no audit stream is sending one.");
    expect(archiveGap({ retentionDays: 2555, stoppedBy: "done", cutoff: null, enabledStreams: 1 })).toMatch(/^Your workspace keeps audit history for 7 years\./);
    expect(archiveGap({ retentionDays: 400, stoppedBy: "not_streamed", cutoff: null, enabledStreams: 0 })).toMatch(/for 400 days\. History is due/);
  });
  it("names no gap when there is none to name", () => {
    expect(archiveGap({ retentionDays: 365, stoppedBy: "done", cutoff: null, enabledStreams: 0 })).toBeNull();
    expect(archiveGap({ retentionDays: 365, stoppedBy: "not_streamed", cutoff: null, enabledStreams: 1 })).toBeNull();
    expect(archiveGap({ retentionDays: null, stoppedBy: "not_streamed", cutoff: null, enabledStreams: 0 })).toBeNull();
  });
});

describe("renewing early", () => {
  const now = new Date("2026-12-07T00:00:00Z");
  const at = (d: number) => new Date(now.getTime() + d * 86_400_000);
  it("is offered from the 14-day reminder on, only while a year is running", () => {
    expect(archiveRenewEarly("active", at(14), now)).toBe(true);
    expect(archiveRenewEarly("active", at(3), now)).toBe(true);
    expect(archiveRenewEarly("active", at(15), now)).toBe(false);
    expect(archiveRenewEarly("lapsed", at(-1), now)).toBe(false);
    expect(archiveRenewEarly("not_started", null, now)).toBe(false);
  });
});
