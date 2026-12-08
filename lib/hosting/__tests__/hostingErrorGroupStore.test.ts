import { beforeEach, describe, expect, it, vi } from "vitest";

const groups = new Map<string, { id: string; slot: string; fingerprint: string; status: string; count: number; lastSeenAt: Date; title: string }>();
const alerts: Array<{ slot: string; summary: string }> = [];
const audits: unknown[] = [];
let olderErrorLine = false;
let raceOnCreate = false;
vi.mock("server-only", () => ({}));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async (_p: unknown, e: unknown) => { audits.push(e); } }));
vi.mock("@/lib/hosting/hostingAlertsStore", () => ({ alertOnNewError: async (_o: string, _s: string, slot: string, summary: string) => { alerts.push({ slot, summary }); } }));
vi.mock("@/lib/db", () => ({
  prisma: {
    hostingErrorGroup: {
      findMany: async ({ where }: { where: { slot: { in: string[] }; fingerprint?: { in: string[] } } }) => [...groups.values()].filter((g) => where.slot.in.includes(g.slot) && (!where.fingerprint || where.fingerprint.in.includes(g.fingerprint))),
      groupBy: async ({ where }: { where: { slot: { in: string[] } } }) => [...new Set([...groups.values()].filter((g) => where.slot.in.includes(g.slot)).map((g) => g.slot))].map((slot) => ({ slot, _count: { _all: 1 } })),
      create: async ({ data }: { data: { slot: string; fingerprint: string; count: number; lastSeenAt: Date; title: string } }) => {
        if (raceOnCreate) { raceOnCreate = false; groups.set(`${data.slot}|${data.fingerprint}`, { id: "raced", status: "open", ...data }); throw Object.assign(new Error("unique"), { code: "P2002" }); }
        groups.set(`${data.slot}|${data.fingerprint}`, { id: `g${groups.size + 1}`, status: "open", ...data });
      },
      update: async ({ where, data }: { where: { id: string }; data: { count?: { increment: number }; status?: string; lastSeenAt?: Date } }) => {
        const g = [...groups.values()].find((x) => x.id === where.id)!;
        if (data.count) g.count += data.count.increment;
        if (data.status) g.status = data.status;
        if (data.lastSeenAt) g.lastSeenAt = data.lastSeenAt;
      },
      updateMany: async ({ where, data }: { where: { slot: string; fingerprint: string }; data: { count: { increment: number } } }) => { const g = groups.get(`${where.slot}|${where.fingerprint}`); if (g) g.count += data.count.increment; return { count: g ? 1 : 0 }; },
      findFirst: async ({ where }: { where: { id: string } }) => [...groups.values()].find((g) => g.id === where.id) ?? null,
    },
    hostingRuntimeLog: { findFirst: async () => (olderErrorLine ? { id: BigInt(1) } : null) },
    hostingRollout: { findFirst: async () => ({ commitSha: "abc1234def" }), findMany: async () => [] },
    hostingApp: { findFirst: async ({ where }: { where: { id: string } }) => (where.id === "app1" ? { id: "app1" } : null) },
    hostingTarget: { findMany: async () => [{ slot: "web-prod", environmentId: "e-prod" }] },
    environment: { findMany: async () => [{ id: "e-prod", name: "Production", tier: "prod" }] },
  },
}));

const now = new Date("2026-12-08T09:00:00Z");
const batch = (fingerprint: string, title = `Error: ${fingerprint}`, count = 1) => ({ slot: "web-prod", fingerprint, title, sample: title, count, firstAt: now, lastAt: now, rolloutId: "r1" });

describe("recordErrorGroups", () => {
  beforeEach(() => { groups.clear(); alerts.length = 0; audits.length = 0; olderErrorLine = false; raceOnCreate = false; });

  it("creates a new issue and alerts once per environment, naming the release and how many others", async () => {
    const { recordErrorGroups } = await import("../hostingErrorGroupStore");
    await recordErrorGroups("org", "srv", () => "app1", [batch("aaaaaaaaaaaaaaaa", "Error: boom", 3), batch("bbbbbbbbbbbbbbbb")], now);
    expect(groups.get("web-prod|aaaaaaaaaaaaaaaa")).toMatchObject({ count: 3, status: "open" });
    expect(alerts).toEqual([{ slot: "web-prod", summary: "A new error appeared in release abc1234: Error: boom (and 1 more this minute; see Logs → Errors)" }]);
  });

  it("only counts an issue seen before, and stays quiet for ignored ones", async () => {
    const { recordErrorGroups } = await import("../hostingErrorGroupStore");
    groups.set("web-prod|aaaaaaaaaaaaaaaa", { id: "g1", slot: "web-prod", fingerprint: "aaaaaaaaaaaaaaaa", status: "open", count: 5, lastSeenAt: now, title: "x" });
    groups.set("web-prod|cccccccccccccccc", { id: "g2", slot: "web-prod", fingerprint: "cccccccccccccccc", status: "ignored", count: 5, lastSeenAt: now, title: "y" });
    await recordErrorGroups("org", "srv", () => "app1", [batch("aaaaaaaaaaaaaaaa", "x", 2), batch("cccccccccccccccc", "y")], now);
    expect(groups.get("web-prod|aaaaaaaaaaaaaaaa")!.count).toBe(7);
    expect(groups.get("web-prod|cccccccccccccccc")).toMatchObject({ count: 6, status: "ignored" });
    expect(alerts).toEqual([]);
  });

  it("reopens a resolved issue that comes back and alerts", async () => {
    const { recordErrorGroups } = await import("../hostingErrorGroupStore");
    groups.set("web-prod|aaaaaaaaaaaaaaaa", { id: "g1", slot: "web-prod", fingerprint: "aaaaaaaaaaaaaaaa", status: "resolved", count: 5, lastSeenAt: now, title: "Error: boom" });
    await recordErrorGroups("org", "srv", () => "app1", [batch("aaaaaaaaaaaaaaaa", "Error: boom")], now);
    expect(groups.get("web-prod|aaaaaaaaaaaaaaaa")!.status).toBe("open");
    expect(alerts[0]!.summary).toBe("An error marked resolved came back in release abc1234: Error: boom");
  });

  it("records quietly the first time an environment that already printed errors gets issues", async () => {
    const { recordErrorGroups } = await import("../hostingErrorGroupStore");
    olderErrorLine = true;
    await recordErrorGroups("org", "srv", () => "app1", [batch("aaaaaaaaaaaaaaaa")], now);
    expect(groups.size).toBe(1);
    expect(alerts).toEqual([]);
  });

  it("counts on the row another report just created, without a second alert", async () => {
    const { recordErrorGroups } = await import("../hostingErrorGroupStore");
    raceOnCreate = true;
    await recordErrorGroups("org", "srv", () => "app1", [batch("aaaaaaaaaaaaaaaa", "x", 4)], now);
    expect(groups.get("web-prod|aaaaaaaaaaaaaaaa")!.count).toBe(8);
    expect(alerts).toEqual([]);
  });
});

describe("setIssueStatus", () => {
  beforeEach(() => { groups.clear(); audits.length = 0; });

  it("changes an issue of this app and audits it", async () => {
    const { setIssueStatus } = await import("../hostingErrorGroupStore");
    groups.set("web-prod|aaaaaaaaaaaaaaaa", { id: "g1", slot: "web-prod", fingerprint: "aaaaaaaaaaaaaaaa", status: "open", count: 5, lastSeenAt: now, title: "Error: boom" });
    expect(await setIssueStatus({ organizationId: "org", userId: "u1" }, "app1", "g1", "resolved", now)).toEqual({ ok: true });
    expect(groups.get("web-prod|aaaaaaaaaaaaaaaa")!.status).toBe("resolved");
    expect(audits[0]).toMatchObject({ kind: "hosting.issue_status", summary: "Resolved error “Error: boom” in Production" });
  });

  it("refuses other apps, odd ids and issues it can't find", async () => {
    const { setIssueStatus } = await import("../hostingErrorGroupStore");
    expect(await setIssueStatus({ organizationId: "org", userId: "u1" }, "other", "g1", "resolved", now)).toEqual({ ok: false, error: "app_not_found" });
    expect(await setIssueStatus({ organizationId: "org", userId: "u1" }, "app1", "../g", "resolved", now)).toEqual({ ok: false, error: "issue_not_found" });
    expect(await setIssueStatus({ organizationId: "org", userId: "u1" }, "app1", "nope", "resolved", now)).toEqual({ ok: false, error: "issue_not_found" });
    expect(audits).toEqual([]);
  });
});
