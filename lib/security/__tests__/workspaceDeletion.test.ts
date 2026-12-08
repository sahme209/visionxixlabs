import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { WORKSPACE_DATA_TABLES } from "../workspaceDataTables";
import {
  addCounts, afterPass, buildReceipt, canonicalJson, deletionRefusal, deletionView, DELETION_MAX_PASSES, planStillBills, receiptDigest, receiptEmail, scheduledFor, signReceiptDigest, type RequestFacts,
} from "../workspaceDeletion";
import { deletionPass } from "../workspaceDeletionServer";

const ok: RequestFacts = { role: "owner", organizationId: "org_a", personalWorkspaceId: "org_me", confirm: "org_a", activeLegalHolds: 0, plan: null, open: false };

describe("workspace data tables", () => {
  it("lists every model keyed by organizationId exactly once, and never the deletion record itself", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].filter((m) => /^\s*organizationId\s+String/m.test(m[2])).map((m) => m[1]);
    const missing = models.filter((m) => !WORKSPACE_DATA_TABLES.includes(m));
    expect(missing, `add these models to lib/security/workspaceDataTables.ts`).toEqual([]);
    expect(WORKSPACE_DATA_TABLES.filter((t) => !models.includes(t))).toEqual([]);
    expect(new Set(WORKSPACE_DATA_TABLES).size).toBe(WORKSPACE_DATA_TABLES.length);
    expect(WORKSPACE_DATA_TABLES).not.toContain("WorkspaceDeletion");
  });
  it("clears access first", () => {
    expect(WORKSPACE_DATA_TABLES.slice(0, 2)).toEqual(["ApiKey", "OrgMembership"]);
  });
});

describe("deletionRefusal", () => {
  it("allows an owner of a shared workspace who typed its ID", () => expect(deletionRefusal(ok)).toBeNull());
  it("refuses in order", () => {
    expect(deletionRefusal({ ...ok, role: "admin" })).toBe("owner_required");
    expect(deletionRefusal({ ...ok, personalWorkspaceId: "org_a" })).toBe("personal_workspace");
    expect(deletionRefusal({ ...ok, confirm: "org_b" })).toBe("confirm_mismatch");
    expect(deletionRefusal({ ...ok, open: true })).toBe("already_scheduled");
    expect(deletionRefusal({ ...ok, activeLegalHolds: 1 })).toBe("legal_hold_active");
    expect(deletionRefusal({ ...ok, plan: "unreadable" })).toBe("plan_unreadable");
    expect(deletionRefusal({ ...ok, plan: { status: "active", stripeSubscriptionId: "sub_1", cancelAtPeriodEnd: false } })).toBe("cancel_plan_first");
  });
  it("trims what was typed", () => expect(deletionRefusal({ ...ok, confirm: " org_a \n" })).toBeNull());
});

describe("planStillBills", () => {
  it("only a live subscription that will renew", () => {
    expect(planStillBills(null)).toBe(false);
    expect(planStillBills({ status: "active", stripeSubscriptionId: null, cancelAtPeriodEnd: false })).toBe(false);
    expect(planStillBills({ status: "active", stripeSubscriptionId: "s", cancelAtPeriodEnd: true })).toBe(false);
    expect(planStillBills({ status: "canceled", stripeSubscriptionId: "s", cancelAtPeriodEnd: false })).toBe(false);
    for (const status of ["active", "trialing", "past_due"]) expect(planStillBills({ status, stripeSubscriptionId: "s", cancelAtPeriodEnd: false })).toBe(true);
  });
});

describe("afterPass", () => {
  it("completes only on a clean empty pass", () => {
    expect(afterPass({ removed: {}, failed: {}, partial: false }, 2)).toBe("completed");
    expect(afterPass({ removed: { ApiKey: 0 }, failed: {}, partial: false }, 2)).toBe("completed");
  });
  it("continues while rows go, and on a partial pass", () => {
    expect(afterPass({ removed: { ApiKey: 3 }, failed: {}, partial: false }, 1)).toBe("continue");
    expect(afterPass({ removed: { ApiKey: 3 }, failed: { Run: "P2003" }, partial: false }, 1)).toBe("continue");
    expect(afterPass({ removed: {}, failed: {}, partial: true }, 1)).toBe("continue");
  });
  it("stops as incomplete when failures make no progress or passes run out", () => {
    expect(afterPass({ removed: {}, failed: { Run: "P2003" }, partial: false }, 3)).toBe("incomplete");
    expect(afterPass({ removed: { ApiKey: 1 }, failed: {}, partial: false }, DELETION_MAX_PASSES)).toBe("incomplete");
  });
  it("adds counts", () => expect(addCounts({ A: 1 }, { A: 2, B: 0, C: 4 })).toEqual({ A: 3, C: 4 }));
});

describe("deletionPass", () => {
  it("records counts and failures without throwing", async () => {
    const remove = vi.fn(async (t: string) => { if (t === "B") throw Object.assign(new Error("fk"), { code: "P2003" }); return t === "A" ? 2 : 0; });
    expect(await deletionPass("org_a", Date.now() + 10_000, ["A", "B", "C"], remove)).toEqual({ removed: { A: 2 }, failed: { B: "P2003" }, partial: false });
    expect(remove).toHaveBeenCalledWith("A", "org_a");
  });
  it("stops early when out of time", async () => {
    const remove = vi.fn(async () => 1);
    expect(await deletionPass("org_a", Date.now() - 1, ["A"], remove)).toEqual({ removed: {}, failed: {}, partial: true });
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("receipt", () => {
  const now = new Date("2026-12-15T10:00:00Z");
  const base = { workspaceId: "org_a", workspaceName: "Acme", requestedEmail: "o@acme.test", requestedAt: new Date("2026-12-08T10:00:00Z"), scheduledFor: scheduledFor(new Date("2026-12-08T10:00:00Z")), startedAt: now, finishedAt: now };
  it("counts rows, never content, and has a stable digest", () => {
    const r = buildReceipt({ ...base, status: "completed", removed: { B: 2, A: 3, Z: 0 }, failed: {} });
    expect(r.scheduledFor).toBe("2026-12-15T10:00:00.000Z");
    expect(r.tables).toEqual([{ table: "A", rows: 3 }, { table: "B", rows: 2 }]);
    expect(r.totalRows).toBe(5);
    expect(r.notRemoved).toEqual([]);
    expect(receiptDigest(r)).toBe(receiptDigest(JSON.parse(JSON.stringify(r))));
    expect(receiptDigest(r)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("names what was not removed when incomplete", () => {
    const r = buildReceipt({ ...base, status: "incomplete", removed: { A: 1 }, failed: { BotTaskRunEvent: "P2010" } });
    expect(r.notRemoved).toEqual([{ table: "BotTaskRunEvent", reason: "P2010" }]);
    expect(receiptEmail(r, "d", null).text).toContain("BotTaskRunEvent");
  });
  it("signs only with a long enough key", () => {
    expect(signReceiptDigest("abc", undefined)).toBeNull();
    expect(signReceiptDigest("abc", "short")).toBeNull();
    const key = "k".repeat(32);
    expect(signReceiptDigest("abc", key)).toBe(createHmac("sha256", key).update("v19-workspace-deletion:abc").digest("hex"));
    expect(receiptEmail(buildReceipt({ ...base, status: "completed", removed: {}, failed: {} }), "d", null).text).toContain("not signed");
  });
  it("canonical JSON sorts keys at every level", () => expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"b":1}'));
});

describe("deletionView", () => {
  it("hides cancelled requests and allows cancel only while waiting", () => {
    const at = new Date("2026-12-15T00:00:00Z");
    expect(deletionView(null).status).toBe("none");
    expect(deletionView({ status: "cancelled", scheduledFor: at, requestedEmail: "x" }).status).toBe("none");
    expect(deletionView({ status: "scheduled", scheduledFor: at, requestedEmail: "x" })).toEqual({ status: "scheduled", account: false, scheduledFor: at.toISOString(), requestedBy: "x", canCancel: true });
    expect(deletionView({ status: "deleting", scheduledFor: at, requestedEmail: "x" }).canCancel).toBe(false);
  });
});
