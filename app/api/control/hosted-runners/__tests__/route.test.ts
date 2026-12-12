import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  ctx: vi.fn(), live: vi.fn(), money: vi.fn(), audit: vi.fn(), sameOrigin: vi.fn(),
  setting: { findUnique: vi.fn(), upsert: vi.fn() }, charge: { findMany: vi.fn() }, job: { findMany: vi.fn() },
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.sameOrigin }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/ci/hostedRunnerStore", () => ({ hostedMoney: m.money }));
vi.mock("@/lib/db", () => ({ prisma: { hostedRunnerSetting: m.setting, hostedRunCharge: m.charge, ciJob: m.job } }));
vi.mock("@/lib/ci/hostedRunners", async (orig) => ({ ...(await orig<typeof import("@/lib/ci/hostedRunners")>()), hostedRunnersLive: m.live }));

import { GET, POST } from "../route";

const admin = { isAuthenticated: true, organizationId: "org", userId: "u", email: "a@acme.example", roles: ["admin"] };
const member = { ...admin, roles: ["member"] };
const post = (body: unknown) => POST(new Request("https://visionxixlabs.com/api/control/hosted-runners", { method: "POST", body: JSON.stringify(body) }) as never);

beforeEach(() => {
  vi.clearAllMocks();
  m.sameOrigin.mockReturnValue(true);
  m.live.mockReturnValue(true);
  m.money.mockResolvedValue({ spentCents: 340, heldCents: 48 });
  m.setting.findUnique.mockResolvedValue(null);
  m.charge.findMany.mockResolvedValue([]);
  m.job.findMany.mockResolvedValue([]);
});

describe("GET /api/control/hosted-runners", () => {
  it("needs a workspace member", async () => {
    m.ctx.mockResolvedValue({ isAuthenticated: false, roles: [] });
    expect((await GET()).status).toBe(403);
  });

  it("says not live and reads nothing while V19 doesn't offer them", async () => {
    m.ctx.mockResolvedValue(admin); m.live.mockReturnValue(false);
    expect(await (await GET()).json()).toEqual({ ok: true, data: { live: false } });
    expect(m.setting.findUnique).not.toHaveBeenCalled();
  });

  it("returns the default limit, the meter and each run's charge sentence", async () => {
    m.ctx.mockResolvedValue(member);
    m.charge.findMany.mockResolvedValue([{ ciJobId: "j1", status: "charged", cents: 10, holdCents: null, sentence: "10¢ for 7m 41s of tests.", createdAt: new Date("2026-12-12T09:00:00Z"), settledAt: new Date("2026-12-12T09:09:00Z") }]);
    m.job.findMany.mockResolvedValue([{ id: "j1", owner: "acme", name: "api", commitSha: "abcdef1234" }]);
    const { data } = await (await GET()).json();
    expect(data).toMatchObject({ live: true, canManage: false, enabled: false, speed: "standard", monthlyLimitCents: 2000 });
    expect(data.meter.label).toBe("$3.40 of $20.00 used this month");
    expect(data.speeds.map((s: { rate: string }) => s.rate)).toEqual(["0.6¢ a minute", "1.2¢ a minute"]);
    expect(data.charges[0]).toMatchObject({ repository: "acme/api", sentence: "10¢ for 7m 41s of tests.", at: "2026-12-12T09:09:00.000Z" });
  });
});

describe("POST /api/control/hosted-runners", () => {
  it("only owners and admins, only same origin, only while offered", async () => {
    m.ctx.mockResolvedValue(member);
    expect((await post({ enabled: true, speed: "standard", monthlyLimitCents: 2000 })).status).toBe(403);
    m.ctx.mockResolvedValue(admin); m.sameOrigin.mockReturnValue(false);
    expect((await post({ enabled: true, speed: "standard", monthlyLimitCents: 2000 })).status).toBe(403);
    m.sameOrigin.mockReturnValue(true); m.live.mockReturnValue(false);
    expect((await post({ enabled: true, speed: "standard", monthlyLimitCents: 2000 })).status).toBe(409);
    expect(m.setting.upsert).not.toHaveBeenCalled();
  });

  it("refuses limits outside $5 to $5,000 and unknown speeds", async () => {
    m.ctx.mockResolvedValue(admin);
    for (const body of [{ enabled: true, speed: "standard", monthlyLimitCents: 499 }, { enabled: true, speed: "turbo", monthlyLimitCents: 2000 }, { enabled: "yes", speed: "fast", monthlyLimitCents: 2000 }]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(m.setting.upsert).not.toHaveBeenCalled();
  });

  it("saves and audits the change with what it was before", async () => {
    m.ctx.mockResolvedValue(admin);
    m.setting.findUnique.mockResolvedValue({ enabled: false, speed: "standard", monthlyLimitCents: 2000 });
    expect((await post({ enabled: true, speed: "fast", monthlyLimitCents: 5000 })).status).toBe(200);
    expect(m.setting.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { enabled: true, speed: "fast", monthlyLimitCents: 5000, updatedByUserId: "u" } }));
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "hosted_runner.setting_changed", detail: expect.objectContaining({ before: { enabled: false, speed: "standard", monthlyLimitCents: 2000 } }) }));
  });
});
