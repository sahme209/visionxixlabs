import { afterEach, describe, expect, it, vi } from "vitest";
const { create, deleteMany } = vi.hoisted(() => ({ create: vi.fn(async (_x: unknown) => ({})), deleteMany: vi.fn(async (_x: unknown) => ({ count: 0 })) }));
vi.mock("@/lib/db", () => ({ prisma: { statusSample: { create, deleteMany, findFirst: vi.fn(async () => null) } } }));
vi.mock("@/lib/status/incidentAutopilot.server", () => ({ runIncidentAutopilot: vi.fn(async () => []) }));
vi.mock("@/lib/status/publicStatusBuilder", () => ({ buildPublicStatus: async () => ({ generatedAt: "", overall: "operational", components: [{ id: "a", label: "A", verdict: "operational", detail: "secret detail" }] }) }));
import { GET } from "../route";

const req = (auth?: string) => new Request("https://x/api/cron/status-sample", { headers: auth ? { authorization: auth } : {} }) as never;
afterEach(() => { delete process.env.CRON_SECRET; create.mockClear(); });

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
});
