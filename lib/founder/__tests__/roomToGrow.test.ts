import { describe, expect, it } from "vitest";
import { customerList, type CustomerRow } from "../customerList";
import { leadingFeature, roomToGrow } from "../roomToGrow";

const NOW = new Date("2026-12-09T00:00:00.000Z");
const active = "2026-12-08T00:00:00.000Z";
const row = (id: string, o: Partial<CustomerRow>): CustomerRow => ({
  organizationId: id, score: 100, band: "healthy", reasons: [], paying: true, tier: "pro", lastActiveAt: active, deployments30: 5, aiCalls30: 5, members: 2,
  createdAt: "2026-01-01T00:00:00.000Z", planStatus: "active", paid12mCents: 10_000, ...o,
});
const free = (id: string, o: Partial<CustomerRow>) => row(id, { paying: false, tier: "free", planStatus: null, paid12mCents: 0, ...o });

const rows = [
  row("org_rise_small", { activity: { recent: 30, prior: 12 }, paid12mCents: 5_000 }),
  row("org_rise_big", { activity: { recent: 60, prior: 20 }, paid12mCents: 40_000 }),
  row("org_rise_quiet", { activity: { recent: 60, prior: 20 }, lastActiveAt: "2026-11-01T00:00:00.000Z" }),
  row("org_flat", { activity: { recent: 22, prior: 20 } }),
  free("org_free_busy", { activity: { recent: 80, prior: 10 } }),
  free("org_free_steady", { activity: { recent: 20, prior: 30 } }),
  free("org_free_light", { activity: { recent: 19, prior: 0 } }),
  free("org_free_old", { activity: { recent: 50, prior: 0 }, lastActiveAt: "2026-11-30T00:00:00.000Z" }),
  free("org_free_never", { activity: { recent: 50, prior: 0 }, lastActiveAt: null }),
];

describe("roomToGrow", () => {
  it("lists paying accounts with clearly rising use, largest payers first, and free accounts in steady use, most active first", () => {
    const g = roomToGrow(rows, NOW);
    expect(g.rising).toEqual({ workspaces: 2, paid12mCents: 45_000, top: [
      { organizationId: "org_rise_big", recent: 60, prior: 20, paid12mCents: 40_000 },
      { organizationId: "org_rise_small", recent: 30, prior: 12, paid12mCents: 5_000 },
    ] });
    expect(g.free.top.map((a) => a.organizationId)).toEqual(["org_free_busy", "org_free_steady"]);
    expect(g.headline).toBe("2 paying workspaces at least doubled their use in the last 4 weeks (they paid $450 in 12 months); 2 free workspaces are in steady use without paying.");
  });
  it("speaks in the singular and says plainly when there is nothing", () => {
    expect(roomToGrow([rows[0]], NOW).headline).toBe("1 paying workspace at least doubled its use in the last 4 weeks (they paid $50 in 12 months).");
    expect(roomToGrow([rows[4]], NOW).headline).toBe("1 free workspace is in steady use without paying.");
    const none = roomToGrow([rows[3]], NOW);
    expect(none.headline).toBe("No paying workspace clearly grew its use, and no free workspace is in steady use, right now.");
    expect(none.rising.top).toEqual([]);
  });
  it("keeps at most `top` accounts but counts every one", () => {
    const many = Array.from({ length: 8 }, (_, i) => free(`org_f${i}`, { activity: { recent: 20 + i, prior: 0 } }));
    const g = roomToGrow(many, NOW, 3);
    expect(g.free.workspaces).toBe(8);
    expect(g.free.top.map((a) => a.organizationId)).toEqual(["org_f7", "org_f6", "org_f5"]);
  });
  it("names each account's most used feature only when one was read and used", () => {
    const g = roomToGrow([
      free("org_free_flags", { activity: { recent: 40, prior: 0 }, topFeature: { label: "V19 Flags", last30: 12 } }),
      free("org_free_none", { activity: { recent: 30, prior: 0 } }),
      free("org_free_zero", { activity: { recent: 20, prior: 0 }, topFeature: { label: "Preview window", last30: 0 } }),
      row("org_rise_runner", { activity: { recent: 60, prior: 20 }, topFeature: { label: "V19 Runner", last30: 9 } }),
    ], NOW);
    expect(g.free.top.map((a) => a.topFeature)).toEqual([{ label: "V19 Flags", last30: 12 }, undefined, undefined]);
    expect(g.rising.top[0].topFeature).toEqual({ label: "V19 Runner", last30: 9 });
    expect(g.leadingFeature).toBeUndefined();
  });
  it("names the feature most growing workspaces share, across both groups and beyond the shown top", () => {
    const flags = { label: "V19 Flags", last30: 5 };
    const many = Array.from({ length: 7 }, (_, i) => free(`org_f${i}`, { activity: { recent: 30 + i, prior: 0 }, ...(i < 6 ? { topFeature: i % 3 === 0 ? { label: "Preview window", last30: 4 } : flags } : {}) }));
    const g = roomToGrow([...many, row("org_rise_flags", { activity: { recent: 60, prior: 20 }, topFeature: flags })], NOW, 2);
    expect(g.leadingFeature).toEqual({ label: "V19 Flags", workspaces: 5, of: 7 });
  });
  it("needs two workspaces sharing a feature and breaks ties by name", () => {
    const a = (id: string, label?: string) => ({ organizationId: id, recent: 1, prior: 0, paid12mCents: 0, ...(label ? { topFeature: { label, last30: 3 } } : {}) });
    expect(leadingFeature([a("1", "V19 Flags"), a("2", "Preview window"), a("3")])).toBeUndefined();
    expect(leadingFeature([a("1", "V19 Runner"), a("2", "V19 Flags"), a("3", "V19 Runner"), a("4", "V19 Flags")])).toEqual({ label: "V19 Flags", workspaces: 2, of: 4 });
    expect(leadingFeature([])).toBeUndefined();
    // Rows carrying a top feature with no uses in the window do not count toward it.
    expect(leadingFeature([{ topFeature: { label: "V19 Flags", last30: 0 } }, { topFeature: { label: "V19 Flags", last30: 0 } }])).toBeUndefined();
  });
  it("matches the list filters", () => {
    expect(customerList(rows, "usage_rising", "paid", 200, NOW).rows.map((r) => r.organizationId)).toEqual(["org_rise_big", "org_rise_small"]);
    expect(customerList(rows, "free_active", "active", 200, NOW).counts.free_active).toBe(2);
  });
});
