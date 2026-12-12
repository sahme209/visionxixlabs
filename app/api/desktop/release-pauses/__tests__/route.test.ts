import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), answer: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/deployProcess/releaseStore", () => ({ answerPause: m.answer }));

import { POST } from "../route";

const post = (body: unknown, key?: string) => new NextRequest("https://v19.test/api/desktop/release-pauses", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) } });
const good = { runId: "run1", decision: "continue", note: "Canary looks healthy" };

beforeEach(() => { vi.clearAllMocks(); m.session.mockResolvedValue({ organizationId: "org1", userId: "u1", role: "admin", capabilities: [] }); });

it("answers the pause as the signed-in person with the app's own key, and says the next part started", async () => {
  m.answer.mockResolvedValue({ ok: true, runId: "run1", response: NextResponse.json({ ok: true, data: { executionId: "ex2" } }, { status: 202 }) });
  const res = await POST(post(good, "key-1"));
  expect(await res.json()).toEqual({ ok: true, data: { runId: "run1", outcome: "next_part_started" } });
  expect(m.answer).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1", runId: "run1", decision: "continue", note: "Canary looks healthy", idempotencyKey: "key-1" });
  expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false, requireWorkspaceMembership: true }));
});

it("says when that was the last step, and when the release was stopped", async () => {
  m.answer.mockResolvedValue({ ok: true, runId: "run1", response: NextResponse.json({ ok: true, data: { status: "succeeded" } }) });
  expect((await (await POST(post(good))).json()).data.outcome).toBe("finished");
  m.answer.mockResolvedValue({ ok: true, runId: "run1", response: NextResponse.json({ ok: true, data: { status: "cancelled" } }) });
  expect((await (await POST(post({ ...good, decision: "abort" }))).json()).data.outcome).toBe("stopped");
  expect(m.answer.mock.calls[1]![0].decision).toBe("abort");
});

it("makes a fresh key when the app sent none, never a shared one", async () => {
  m.answer.mockResolvedValue({ ok: true, runId: "run1", response: NextResponse.json({ ok: true, data: {} }) });
  await POST(post(good)); await POST(post(good));
  const [a, b] = m.answer.mock.calls.map((c) => c[0].idempotencyKey);
  expect(a).toMatch(/^[0-9a-f-]{36}$/);
  expect(a).not.toBe(b);
});

it("passes on the rule's refusal with its reason", async () => {
  m.answer.mockResolvedValue({ ok: false, status: 403, error: "pause_not_yours", message: "Only owners and admins can answer this pause." });
  const res = await POST(post(good));
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ ok: false, error: "pause_not_yours", message: "Only owners and admins can answer this pause." });
});

it("returns the governed deploy's own answer when the next part didn't start", async () => {
  m.answer.mockResolvedValue({ ok: false, passthrough: NextResponse.json({ ok: false, error: "environment_frozen" }, { status: 409 }) });
  const res = await POST(post(good));
  expect(res.status).toBe(409);
  expect((await res.json()).error).toBe("environment_frozen");
});

it("refuses a bad payload, a missing session and says when releases aren't installed", async () => {
  expect((await POST(post({ ...good, runId: "../x" }))).status).toBe(400);
  expect((await POST(post({ ...good, decision: "maybe" }))).status).toBe(400);
  expect(m.answer).not.toHaveBeenCalled();
  m.answer.mockRejectedValue(Object.assign(new Error("no table"), { code: "P2021" }));
  expect(await (await POST(post(good))).json()).toEqual({ ok: false, error: "releases_not_installed" });
  m.answer.mockRejectedValue(new Error("db"));
  expect((await (await POST(post(good))).json()).error).toBe("deploy_releases_unavailable");
  m.session.mockResolvedValue(null);
  expect((await POST(post(good))).status).toBe(401);
});
