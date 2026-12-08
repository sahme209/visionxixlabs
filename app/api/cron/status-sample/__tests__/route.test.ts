import { afterEach, describe, expect, it, vi } from "vitest";
const { create, deleteMany, findFirst, autopilot } = vi.hoisted(() => ({ create: vi.fn(async (_x: unknown) => ({})), deleteMany: vi.fn(async (_x: unknown) => ({ count: 0 })), findFirst: vi.fn(async (): Promise<unknown> => null), autopilot: vi.fn(async (_x: unknown) => [] as unknown[]) }));
vi.mock("@/lib/db", () => ({ prisma: { statusSample: { create, deleteMany, findFirst } } }));
vi.mock("@/lib/status/incidentAutopilot.server", () => ({ runIncidentAutopilot: autopilot }));
vi.mock("@/lib/supportAgent/incidentFollowUp.server", () => ({ runIncidentFollowUps: vi.fn(async () => ({ sent: 0 })) }));
vi.mock("@/lib/status/publicStatusBuilder", () => ({ buildPublicStatus: async () => ({ generatedAt: "", overall: "operational", components: [{ id: "a", label: "A", verdict: "operational", detail: "secret detail" }] }) }));
import { GET } from "../route";

const req = (auth?: string) => new Request("https://x/api/cron/status-sample", { headers: auth ? { authorization: auth } : {} }) as never;
afterEach(() => { delete process.env.CRON_SECRET; vi.clearAllMocks(); });

describe("status sampler cron", () => {
  it("refuses when CRON_SECRET is unset or wrong", async () => {
    expect((await GET(req("Bearer x"))).status).toBe(401);
    process.env.CRON_SECRET = "s";
    expect((await GET(req("Bearer x"))).status).toBe(401);
    expect(create).not.toHaveBeenCalled();
  });
  it("stores only component ids and verdicts", async () => {
    process.env.CRON_SECRET = "s";
    expect((await GET(req("Bearer s"))).status).toBe(200);
    expect(create).toHaveBeenCalledWith({ data: { overall: "operational", componentsJson: [{ id: "a", verdict: "operational" }] } });
  });
  it("round 45: a failed prune or previous-sample read never stops the incident checks", async () => {
    process.env.CRON_SECRET = "s";
    findFirst.mockRejectedValueOnce(new Error("db blip"));
    deleteMany.mockRejectedValueOnce(new Error("db blip"));
    const res = await GET(req("Bearer s"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, recorded: true, pruned: 0 });
    expect(autopilot).toHaveBeenCalledWith(expect.objectContaining({ previousComponents: null }));
  });
  it("round 45: a sample that cannot be saved is a failed run, but the incident checks still run", async () => {
    process.env.CRON_SECRET = "s";
    create.mockRejectedValueOnce(new Error("db blip"));
    const res = await GET(req("Bearer s"));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, recorded: false });
    expect(autopilot).toHaveBeenCalledTimes(1);
  });
});
