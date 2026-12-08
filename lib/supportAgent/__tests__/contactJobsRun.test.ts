// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  updateMany: vi.fn(async () => ({ count: 1 })),
  update: vi.fn(async () => ({})),
  lead: vi.fn(async () => ({ id: "l1", source: "contact", email: "a@example.test", name: "A", fullPayload: { message: "hi" } })),
  handle: vi.fn(async () => ({ result: { status: "answered", intent: "x", actions: [] }, delivered: true })),
  audit: vi.fn(async () => undefined),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { agentJob: { findMany: m.findMany, updateMany: m.updateMany, update: m.update }, lead: { findUnique: m.lead } } }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit: m.audit }));
vi.mock("../conversation.server", async (orig) => ({ ...(await orig<typeof import("../conversation.server")>()), handleSupportMessage: m.handle }));
import { processContactJobs, CONTACT_JOBS_BUDGET_MS, alreadyAnswered } from "../jobs.server";

const created = new Date("2026-12-08T08:00:00Z");
const job = (id: string) => ({ id, leadId: "l1", attempts: 0, createdAt: created });
beforeEach(() => { vi.clearAllMocks(); });

it("round 43: stops claiming new jobs once the time budget is spent", async () => {
  m.findMany.mockResolvedValueOnce([job("a"), job("b"), job("c")]);
  let t = 0;
  m.handle.mockImplementation(async () => { t += CONTACT_JOBS_BUDGET_MS; return { result: { status: "answered", intent: "x", actions: [] }, delivered: true }; });
  const out = await processContactJobs({ clock: () => t });
  expect(out).toEqual([{ id: "a", status: "completed" }, { id: "b", status: "deferred" }, { id: "c", status: "deferred" }]);
  expect(m.updateMany).toHaveBeenCalledTimes(1);
});

it("round 43: a failed claim or failed bookkeeping does not stop the other jobs", async () => {
  m.findMany.mockResolvedValueOnce([job("a"), job("b"), job("c")]);
  m.updateMany.mockRejectedValueOnce(new Error("db blip"));
  m.handle.mockRejectedValueOnce(new Error("model down"));
  m.update.mockRejectedValueOnce(new Error("db blip"));
  m.audit.mockRejectedValueOnce(new Error("db blip"));
  const out = await processContactJobs();
  expect(out).toEqual([{ id: "b", status: "retry", error: "Support job failed" }, { id: "c", status: "completed" }]);
});

const answeredPayload = (at: string) => ({ message: "hi", support: { channel: "contact_form", messages: [{ role: "customer", text: "hi", at }, { role: "v19_support", text: "Here is how", at }] } });

it("round 44: a job whose answer is already saved on the lead is closed without answering again", async () => {
  m.findMany.mockResolvedValueOnce([job("a")]);
  m.lead.mockResolvedValueOnce({ id: "l1", source: "contact", email: "a@example.test", name: "A", fullPayload: answeredPayload("2026-12-08T08:01:00Z") });
  const out = await processContactJobs();
  expect(out).toEqual([{ id: "a", status: "already_answered" }]);
  expect(m.handle).not.toHaveBeenCalled();
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "completed" }) }));
});

it("round 44: a failed completed write after the answer went out never becomes a retry", async () => {
  m.findMany.mockResolvedValueOnce([job("a")]);
  m.update.mockRejectedValueOnce(new Error("db blip"));
  const out = await processContactJobs();
  expect(out).toEqual([{ id: "a", status: "answered_unsaved" }]);
  expect(m.handle).toHaveBeenCalledTimes(1);
  expect(m.update).toHaveBeenCalledTimes(1);
  expect(m.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "pending" }) }));
});

it("round 44: only replies saved since the job was created count as answered", () => {
  expect(alreadyAnswered(answeredPayload("2026-12-08T07:59:00Z"), created)).toBe(false);
  expect(alreadyAnswered(answeredPayload("2026-12-08T08:00:00Z"), created)).toBe(true);
  expect(alreadyAnswered({ message: "hi" }, created)).toBe(false);
  expect(alreadyAnswered(null, created)).toBe(false);
});
