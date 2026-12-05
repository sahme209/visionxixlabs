/* eslint-disable @typescript-eslint/no-explicit-any -- a minimal in-memory Prisma double */
import { describe, expect, it, vi } from "vitest";
import { createNetworkPolicyService } from "../networkPolicyService";

function setup(start = new Date("2027-01-04T10:00:00Z")) {
  let now = start;
  let policyRow: any = null;
  const observations: any[] = [];
  const audits: any[] = [];
  const keyOf = (w: any) => w.organizationId_subject_ip_surface;
  const find = (k: any) => observations.find((o) => o.organizationId === k.organizationId && o.subject === k.subject && o.ip === k.ip && o.surface === k.surface);
  const db: any = {
    workspaceNetworkPolicy: {
      findUnique: vi.fn(async () => policyRow && { ...policyRow }),
      upsert: vi.fn(async ({ create, update }: any) => (policyRow = { ...(policyRow ?? create), ...update, updatedAt: now })),
    },
    networkPolicyObservation: {
      findUnique: async ({ where }: any) => { const o = find(keyOf(where)); return o && { ...o }; },
      create: async ({ data }: any) => { observations.push({ count: 1, ...data }); },
      update: async ({ where, data }: any) => { const o = find(keyOf(where)); Object.assign(o, { lastSeenAt: data.lastSeenAt, outcome: data.outcome, count: o.count + 1 }); },
      findMany: async ({ where }: any) => observations.filter((o) => o.organizationId === where.organizationId && o.lastSeenAt >= where.lastSeenAt.gte),
    },
    auditEvent: { create: async ({ data }: any) => { audits.push(data); } },
  };
  const dispatch = vi.fn(async () => undefined);
  const svc = createNetworkPolicyService(db, { dispatch, clock: () => now });
  return { db, svc, audits, observations, dispatch, advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
}

const office = [{ cidr: "203.0.113.0/24", label: "Office" }];

describe("network policy service", () => {
  it("lets only owners change it, and audits the change with what it replaced", async () => {
    const s = setup();
    expect(await s.svc.set("org", "u1", false, { mode: "monitor", entries: office }, "203.0.113.2")).toMatchObject({ ok: false, status: 403 });
    const r = await s.svc.set("org", "u1", true, { mode: "monitor", entries: office }, "198.51.100.1");
    expect(r).toMatchObject({ ok: true, value: { mode: "monitor", entries: office } });
    expect(s.audits[0]).toMatchObject({ kind: "security.network_policy_updated", actorUserId: "u1" });
    expect(s.audits[0].detailJson).toMatchObject({ before: null, savedFrom: "198.51.100.1" });
  });

  it("refuses to enforce a list that would lock out the owner saving it", async () => {
    const s = setup();
    expect(await s.svc.set("org", "u1", true, { mode: "enforce", entries: office }, "198.51.100.1")).toMatchObject({ ok: false, error: "would_lock_you_out", status: 409 });
    expect(s.db.workspaceNetworkPolicy.upsert).not.toHaveBeenCalled();
  });

  it("monitor mode records but never blocks", async () => {
    const s = setup();
    await s.svc.set("org", "owner", true, { mode: "monitor", entries: office }, null);
    expect(await s.svc.check("org", "u2", "198.51.100.7", "browser")).toBe(true);
    expect(await s.svc.check("org", "u2", "203.0.113.9", "browser")).toBe(true);
    expect(s.observations).toHaveLength(1);
    expect(s.observations[0]).toMatchObject({ subject: "u2", ip: "198.51.100.7", surface: "browser", outcome: "observed" });
    expect(s.dispatch).not.toHaveBeenCalled();
  });

  it("enforce blocks outside the list, alerts once, then at most hourly", async () => {
    const s = setup();
    await s.svc.set("org", "owner", true, { mode: "enforce", entries: office }, "203.0.113.2");
    expect(await s.svc.check("org", "u2", "203.0.113.50", "desktop")).toBe(true);
    expect(await s.svc.check("org", "u2", "198.51.100.7", "desktop")).toBe(false);
    expect(await s.svc.check("org", "u2", "198.51.100.7", "desktop")).toBe(false);
    expect(s.dispatch).toHaveBeenCalledTimes(1);
    expect(s.dispatch).toHaveBeenCalledWith({ organizationId: "org", eventKind: "security.network_access_blocked", data: { subject: "u2", ip: "198.51.100.7", surface: "desktop" } });
    s.advance(20 * 60_000);
    expect(await s.svc.check("org", "u2", "198.51.100.7", "desktop")).toBe(false);
    expect(s.dispatch).toHaveBeenCalledTimes(1);
    s.advance(61 * 60_000);
    expect(await s.svc.check("org", "u2", "198.51.100.7", "desktop")).toBe(false);
    expect(s.dispatch).toHaveBeenCalledTimes(2);
    expect(s.audits.filter((a) => a.kind === "security.network_access_blocked")).toHaveLength(2);
  });

  it("leaves API keys alone unless included", async () => {
    const s = setup();
    await s.svc.set("org", "owner", true, { mode: "enforce", entries: office }, "203.0.113.2");
    expect(await s.svc.check("org", "api_key:k1", "198.51.100.7", "api_key")).toBe(true);
    await s.svc.set("org", "owner", true, { mode: "enforce", entries: office, applyToApiKeys: true }, "203.0.113.2");
    expect(await s.svc.check("org", "api_key:k1", "198.51.100.7", "api_key")).toBe(false);
  });

  it("allows when the policy can't be read, and blocks even if recording fails", async () => {
    const s = setup();
    s.db.workspaceNetworkPolicy.findUnique.mockRejectedValueOnce(new Error("relation does not exist"));
    expect(await s.svc.check("org", "u2", "198.51.100.7", "browser")).toBe(true);
    await s.svc.set("org", "owner", true, { mode: "enforce", entries: office }, "203.0.113.2");
    s.db.networkPolicyObservation.findUnique = async () => { throw new Error("down"); };
    expect(await s.svc.check("org", "u2", "198.51.100.7", "browser")).toBe(false);
  });

  it("lists the last 7 days of observations", async () => {
    const s = setup();
    await s.svc.set("org", "owner", true, { mode: "monitor", entries: office }, null);
    await s.svc.check("org", "u2", "198.51.100.7", "browser");
    s.advance(8 * 86_400_000);
    await s.svc.check("org", "u3", "198.51.100.8", "desktop");
    const list = await s.svc.observations("org");
    expect(list.map((o) => o.subject)).toEqual(["u3"]);
  });
});
