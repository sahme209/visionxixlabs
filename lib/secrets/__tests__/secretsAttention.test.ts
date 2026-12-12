import { describe, expect, it } from "vitest";
import { attentionItems, consumerHref, freshnessLabel, latestBlocked, orderSecrets, versionRail } from "../secretsAttention";
import type { SecretView } from "../secretsViews";

// Synthetic views only: no secret value exists in this file (views never carry one).
const at = "2026-12-07T12:00:00.000Z";
function secret(over: Partial<SecretView> = {}): SecretView {
  return {
    id: "s1", name: "db_password", reference: "secret://v19/db_password", environmentId: "env_prod", scope: "Production", tier: "prod", description: "",
    version: 2, fingerprint: "fp_2", updatedAt: at, lastReadAt: null, rotateEveryDays: null, rotation: { status: "no_policy", dueAt: null, daysLeft: null },
    versions: [
      { version: 2, fingerprint: "fp_2", source: "set", changeId: "chg_2", createdAt: at, retiredAt: null, restorable: false, current: true },
      { version: 1, fingerprint: "fp_1", source: "set", changeId: null, createdAt: at, retiredAt: at, restorable: true, current: false },
    ],
    consumers: [], rotationComplete: true, pending: null, reusedInNonProduction: false, ...over,
  };
}
const consumer = (key: string, version: number, kind = "hosting") => ({ kind, key, label: key, lastRunId: `run_${key}`, version, lastUsedAt: at, current: version >= 2 });

describe("attentionItems", () => {
  it("puts a leaked secret first until a new value is set and every workload has moved on", () => {
    const leak = (status: "live" | "running" | "contained", exposedWorkloads: number) => ({ version: 2, at, note: "Pasted into a public issue", status, exposedWorkloads });
    const live = attentionItems([secret({ id: "re", name: "a_reuse", reusedInNonProduction: true }), secret({ id: "lk", name: "z_leak", leak: leak("live", 1), consumers: [consumer("api", 2)] })]);
    expect(live.map((i) => i.kind)).toEqual(["leaked", "reused"]);
    expect(live[0]).toMatchObject({ severity: "urgent", title: "Leaked value is still live", next: { kind: "rotate" } });
    expect(live[0]!.detail).toContain("1 workload has received it");
    const running = attentionItems([secret({ version: 3, leak: leak("running", 1), consumers: [consumer("api", 2), consumer("web", 3)], rotationComplete: false })]);
    expect(running[0]).toMatchObject({ kind: "leaked", title: "1 workload still runs the leaked value", next: { kind: "open", href: "/control/hosting" } });
    expect(attentionItems([secret({ version: 3, leak: leak("contained", 0), consumers: [consumer("web", 3)] })])).toEqual([]);
  });
  it("marks leaked versions on the rail", () => {
    const rail = versionRail(secret({ version: 2, leak: { version: 1, at, note: "", status: "running", exposedWorkloads: 1 }, consumers: [consumer("api", 1)], versions: [
      { version: 2, fingerprint: "fp_2", source: "set", changeId: null, createdAt: at, retiredAt: null, restorable: false, current: true },
      { version: 1, fingerprint: "fp_1", source: "set", changeId: null, createdAt: at, retiredAt: at, restorable: false, current: false, leaked: true },
    ] }));
    expect(rail.map((r) => [r.version, !!r.leaked])).toEqual([[1, true], [2, false]]);
  });
  it("asks to delete a secret nothing has used, last and never while a change waits", () => {
    const items = attentionItems([
      secret({ id: "old", name: "z_old", unusedDays: 45 }),
      secret({ id: "due", name: "a_due", rotation: { status: "due_soon", dueAt: at, daysLeft: 3 }, unusedDays: 45 }),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["due_soon", "unused"]);
    expect(items[1]).toMatchObject({ severity: "soon", title: "Nothing has used this in 45 days", next: { kind: "delete" } });
    const pending = { id: "scr_9", name: "z_old", environmentId: "env_prod", scope: "Production", action: "delete" as const, fingerprint: "", rollbackToVersion: null, reason: "unused", status: "awaiting_approval", changeId: "chg", approvalRequestId: "apr", governedBy: "Production", blockedReason: null, blockedDetail: null, appliedVersion: null, requestedBy: "u1", createdAt: at, completedAt: null };
    expect(attentionItems([secret({ unusedDays: 45, pending })]).map((i) => i.kind)).toEqual(["awaiting_approval"]);
  });
  it("is empty when nothing needs a person", () => {
    expect(attentionItems([secret()])).toEqual([]);
  });
  it("orders urgent problems first and gives one next step each", () => {
    const items = attentionItems([
      secret({ id: "due", name: "a_due", rotation: { status: "due_soon", dueAt: at, daysLeft: 3 } }),
      secret({ id: "stale", name: "b_stale", consumers: [consumer("api", 1), consumer("web", 2)], rotationComplete: false }),
      secret({ id: "reuse", name: "c_reuse", reusedInNonProduction: true }),
      secret({ id: "over", name: "d_over", rotateEveryDays: 90, rotation: { status: "overdue", dueAt: at, daysLeft: -2 } }),
    ]);
    expect(items.map((i) => [i.secretId, i.kind, i.severity])).toEqual([
      ["reuse", "reused", "urgent"], ["over", "overdue", "urgent"], ["stale", "stale_workloads", "urgent"], ["due", "due_soon", "soon"],
    ]);
    expect(items[0]!.next).toEqual({ kind: "rotate" });
    expect(items[2]!.next).toEqual({ kind: "open", href: "/control/hosting", label: "Open Hosting" });
    expect(items[2]!.detail).toContain("hosting app api on v1");
  });
  it("shows a waiting change instead of asking to rotate again", () => {
    const pending = { id: "scr_1", name: "db_password", environmentId: "env_prod", scope: "Production", action: "set" as const, fingerprint: "fp_3", rollbackToVersion: null, reason: "quarterly rotation", status: "awaiting_approval", changeId: "chg", approvalRequestId: "apr", governedBy: "Production", blockedReason: null, blockedDetail: null, appliedVersion: null, requestedBy: "u1", createdAt: at, completedAt: null };
    const items = attentionItems([secret({ pending, rotation: { status: "overdue", dueAt: at, daysLeft: -1 } })]);
    expect(items).toHaveLength(1);
    expect(items[0]!.kind).toBe("awaiting_approval");
    expect(items[0]!.next).toMatchObject({ kind: "open", href: "/control/governance" });
  });
  it("keeps a refused change visible because the old value is still live", () => {
    const items = attentionItems([secret()], [{ name: "db_password", environmentId: "env_prod", detail: "Production is frozen" }]);
    expect(items[0]).toMatchObject({ kind: "blocked", severity: "urgent" });
    expect(items[0]!.detail).toContain("still live");
  });
});

describe("versionRail", () => {
  it("places each workload under the version it runs", () => {
    const rail = versionRail(secret({ consumers: [consumer("api", 1), consumer("web", 2)] }));
    expect(rail.map((r) => [r.version, r.current, r.consumers.map((c) => c.key)])).toEqual([[1, false, ["api"]], [2, true, ["web"]]]);
  });
  it("keeps a workload on a version older than the kept history", () => {
    const rail = versionRail(secret({ consumers: [consumer("batch", 0, "batch")] }));
    expect(rail[0]).toMatchObject({ version: 0, valueKept: false });
  });
  it("shows only the newest stops", () => {
    const versions = Array.from({ length: 8 }, (_, n) => ({ version: n + 1, fingerprint: `fp_${n + 1}`, source: "set", changeId: null, createdAt: at, retiredAt: null, restorable: true, current: n === 7 }));
    expect(versionRail(secret({ version: 8, versions }), 3).map((r) => r.version)).toEqual([6, 7, 8]);
  });
});

describe("helpers", () => {
  it("orders secrets with attention first", () => {
    const a = secret({ id: "a", name: "a" }), b = secret({ id: "b", name: "b", reusedInNonProduction: true });
    expect(orderSecrets([a, b], attentionItems([a, b])).map((s) => s.id)).toEqual(["b", "a"]);
  });
  it("links each workload kind to where it is rerun", () => {
    expect(consumerHref("runner").href).toBe("/control/runners");
    expect(consumerHref("batch").href).toBe("/control/batch");
  });
  it("labels freshness", () => {
    expect(freshnessLabel(null, 0)).toBe("");
    expect(freshnessLabel(0, 5_000)).toBe("Updated just now");
    expect(freshnessLabel(0, 30_000)).toBe("Updated 30 s ago");
    expect(freshnessLabel(0, 130_000)).toBe("Updated 2 min ago");
  });
});

describe("latestBlocked", () => {
  const req = (name: string, status: string, daysAgo: number) => ({ name, environmentId: "env_prod", status, createdAt: new Date(Date.parse(at) - daysAgo * 86_400_000).toISOString(), blockedReason: "frozen", blockedDetail: null });
  it("keeps only a recent refusal that is still the latest request", () => {
    const list = latestBlocked([req("a", "applied", 0), req("a", "blocked", 1), req("b", "blocked", 2), req("c", "blocked", 9)], Date.parse(at), (r) => `refused: ${r}`);
    expect(list).toEqual([{ name: "b", environmentId: "env_prod", detail: "refused: frozen" }]);
  });
});
