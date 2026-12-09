// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  earlier: null as null | { id: string; ranAt: Date },
  plan: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  decision: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    growthAutopilotDecision: { findFirst: vi.fn(async () => m.earlier), create: m.decision },
    linkedInPostDraft: { update: m.update, updateMany: vi.fn(async () => ({ count: 1 })) },
  },
}));
vi.mock("@/lib/growth/contentPlanner", () => ({ planContent: m.plan }));
vi.mock("@/lib/growth/draftStore", () => ({ createDraft: m.create }));
vi.mock("@/lib/growth/audit", () => ({ writeGrowthAudit: vi.fn(async () => undefined) }));
vi.mock("@/lib/growth/hallucinationCheck", () => ({ checkHallucination: vi.fn(async () => ({ kind: "ok", score: 0.9, notes: "", flags: [] })) }));
vi.mock("@/lib/growth/autopilot", () => ({
  loadAutopilotPolicy: () => ({ enabled: false, confidenceThreshold: 0.8 }),
  decideAutopilotAction: () => ({ kind: "disabled", reason: "off" }),
}));
import { POST } from "../route";

const call = () => POST(new NextRequest("http://localhost/api/cron/linkedin-daily-drafts", { method: "POST", headers: { authorization: "Bearer s3cret" } }));
const drafts = [1, 2, 3].map((i) => ({ body: `Draft number ${i} talks about safe releases today.`, cta: "", hashtags: [], draftedByAgent: "a" }));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CRON_SECRET = "s3cret";
  m.earlier = null;
  m.plan.mockResolvedValue({ drafts, usedLlm: true });
  let n = 0;
  m.create.mockImplementation(async () => ({ id: `d${++n}` }));
  m.update.mockResolvedValue({});
  m.decision.mockResolvedValue({});
});

it("drafts three posts and records the day's decision", async () => {
  const body = await (await call()).json();
  expect(body).toMatchObject({ ok: true, generated: 3, saveFailed: 0 });
  expect(m.decision).toHaveBeenCalledOnce();
});

it("does nothing more once today's run recorded its decision", async () => {
  m.earlier = { id: "x", ranAt: new Date() };
  const body = await (await call()).json();
  expect(body).toMatchObject({ ok: true, alreadyDraftedToday: true });
  expect(m.plan).not.toHaveBeenCalled();
  expect(m.create).not.toHaveBeenCalled();
});

it("keeps the drafts that saved when one save fails", async () => {
  m.update.mockRejectedValueOnce(new Error("db blip"));
  const body = await (await call()).json();
  expect(body).toMatchObject({ ok: true, generated: 2, saveFailed: 1 });
});

it("fails the run when no draft could be saved", async () => {
  m.update.mockRejectedValue(new Error("db down"));
  const res = await call();
  expect(res.status).toBe(500);
  expect(await res.json()).toMatchObject({ ok: false, reason: "drafts_not_saved", saveFailed: 3 });
  expect(m.decision).not.toHaveBeenCalled();
});
