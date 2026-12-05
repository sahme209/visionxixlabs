import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const DAY = 86_400_000;
const T0 = new Date("2026-12-10T00:00:00Z");
const at = (d: number) => new Date(T0.getTime() + d * DAY);

const db = vi.hoisted(() => ({ servers: [] as Row[], periods: [] as Row[], purchases: [] as Row[], hosts: [] as Row[], emails: [] as Row[], audits: [] as Row[] }));

vi.mock("@/lib/db", () => {
  const pick = (rows: Row[], where: Row = {}) => rows.filter((r) => Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && "in" in v) return (v as Row).in.includes(r[k]);
    if (v && typeof v === "object" && "not" in v) return r[k] !== (v as Row).not;
    return r[k] === v;
  }));
  let n = 0;
  return { prisma: {
    managedServer: {
      findMany: async ({ where }: Row) => pick(db.servers, where).map((r) => ({ ...r })),
      update: async ({ where, data }: Row) => { const r = db.servers.find((s) => s.id === where.id)!; Object.assign(r, data); return r; },
    },
    managedServerPeriod: { findMany: async ({ where }: Row) => pick(db.periods, where) },
    addOnPurchase: { findMany: async ({ where }: Row) => pick(db.purchases, where) },
    hostingServer: {
      create: async ({ data }: Row) => { const r = { id: `h${++n}`, status: "pending", ...data }; db.hosts.push(r); return r; },
      update: async ({ where, data }: Row) => { const r = db.hosts.find((h) => h.id === where.id)!; Object.assign(r, data); return r; },
      updateMany: async ({ where, data }: Row) => { const rows = db.hosts.filter((h) => h.id === where.id); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
    },
    orgMembership: { findMany: async () => [{ userId: "u1" }] },
    user: { findMany: async () => [{ email: "owner@example.test" }] },
  } };
});
vi.mock("@/lib/supportAgent/tools.server", () => ({ sendSupportEmail: async (m: Row) => { db.emails.push(m); return true; } }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: async (r: Row) => { db.audits.push(r); } }));

import { reconcileManagedServers } from "../managedServerStore";
import type { ManagedMachines } from "../managedServerAws";

function machines() {
  const calls: string[] = [];
  const state = new Map<string, string>();
  let n = 0;
  const m: ManagedMachines = {
    launch: async ({ clientToken, userData }) => { calls.push(`launch:${clientToken}`); expect(userData).toContain("--token v19he_"); const id = `i-${++n}`; state.set(id, "pending"); return { instanceId: id }; },
    state: async (id) => (state.get(id) ?? "none") as never,
    start: async (id) => { calls.push(`start:${id}`); state.set(id, "pending"); },
    stop: async (id) => { calls.push(`stop:${id}`); state.set(id, "stopped"); },
    terminate: async (id) => { calls.push(`terminate:${id}`); state.set(id, "terminated"); },
  };
  return { m, calls, state };
}

function server(id: string, over: Row = {}) {
  db.servers.push({ id, organizationId: "org", name: id, size: "small", region: "us-east-1", hostingServerId: null, instanceId: null, machineState: "none", generation: 0, cancelledAt: null, deletedAt: null, lastReminderFor: null, createdBy: "u1", createdAt: at(0), ...over });
}
function pay(serverId: string, day: number, status = "paid") {
  const id = `p-${serverId}-${day}`;
  db.purchases.push({ id, status, appliedAt: status === "paid" ? at(day) : null, refundedAmountCents: 0, createdAt: at(day) });
  db.periods.push({ managedServerId: serverId, purchaseId: id });
}

beforeEach(() => { for (const k of Object.keys(db) as (keyof typeof db)[]) db[k].length = 0; });

describe("reconcileManagedServers", () => {
  it("launches only after payment, with a fresh enrollment, and never twice", async () => {
    server("unpaid"); pay("unpaid", 0, "pending");
    server("web"); pay("web", 0);
    const { m, calls } = machines();
    const r1 = await reconcileManagedServers(m, at(0.1));
    expect(r1.launched).toBe(1);
    expect(calls).toEqual(["launch:v19ms-web-1"]);
    const web = db.servers.find((s) => s.id === "web")!;
    expect(web.instanceId).toBe("i-1");
    expect(db.hosts).toHaveLength(1);
    expect(db.hosts[0].enrollmentTokenHash).toMatch(/^[0-9a-f]{64}$/);
    const r2 = await reconcileManagedServers(m, at(0.2));
    expect(r2.launched).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("stops after the grace days, deletes after the hold and revokes the hosting server", async () => {
    server("web", { instanceId: "i-1", machineState: "running", hostingServerId: "h1" });
    db.hosts.push({ id: "h1", status: "active" });
    pay("web", 0);
    const { m, calls, state } = machines();
    state.set("i-1", "running");
    await reconcileManagedServers(m, at(31));
    expect(calls).toEqual([]);
    await reconcileManagedServers(m, at(34));
    expect(calls).toEqual(["stop:i-1"]);
    await reconcileManagedServers(m, at(45));
    expect(calls).toEqual(["stop:i-1", "terminate:i-1"]);
    expect(db.servers[0].deletedAt).toEqual(at(45));
    expect(db.hosts[0].status).toBe("revoked");
    expect(db.audits.map((a) => a.action)).toEqual(["managed_server.stopped", "managed_server.deleted"]);
  });

  it("starts a stopped machine again when the customer renews", async () => {
    server("web", { instanceId: "i-1", machineState: "stopped", hostingServerId: "h1" });
    pay("web", 0); pay("web", 35);
    const { m, calls, state } = machines();
    state.set("i-1", "stopped");
    await reconcileManagedServers(m, at(35.1));
    expect(calls).toEqual(["start:i-1"]);
  });

  it("sends one renewal reminder in the last 7 days", async () => {
    server("web", { instanceId: "i-1", machineState: "running" });
    pay("web", 0);
    const { m, state } = machines();
    state.set("i-1", "running");
    await reconcileManagedServers(m, at(25));
    await reconcileManagedServers(m, at(26));
    expect(db.emails).toHaveLength(1);
    expect(db.emails[0].text).toContain("Nothing renews on its own");
  });

  it("launches nothing without V19's AWS settings, and clears abandoned checkouts", async () => {
    server("web"); pay("web", 0);
    server("old"); pay("old", 0, "pending");
    const r = await reconcileManagedServers(null, at(2));
    expect(r.notConfigured).toBe(true);
    expect(r.launched).toBe(0);
    expect(db.servers.find((s) => s.id === "web")!.lastError).toBe("not_configured");
    expect(db.servers.find((s) => s.id === "old")!.deletedAt).toEqual(at(2));
  });
});
