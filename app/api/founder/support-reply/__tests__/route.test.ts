// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ founder: vi.fn(), sameOrigin: true, draft: vi.fn(), send: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/founder/founderAccess", () => ({ founderContext: m.founder }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => m.sameOrigin }));
vi.mock("@/lib/founder/founderHandOff", () => ({ draftHandOffReply: m.draft, sendHandOffReply: m.send }));
import { POST } from "../route";
const post = (body: unknown) => POST(new NextRequest("http://localhost/api/founder/support-reply", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
const send = { action: "send", leadId: "lead_1", body: "Thanks for writing to us today.", edited: false, expectedVersion: 2 };
beforeEach(() => { vi.clearAllMocks(); m.sameOrigin = true; m.founder.mockResolvedValue({ email: "founder@example.test" }); });

describe("/api/founder/support-reply", () => {
  it("is invisible to anyone who is not the founder and never drafts or sends for them", async () => {
    m.founder.mockResolvedValue(null);
    expect((await post({ action: "draft", leadId: "lead_1" })).status).toBe(404);
    expect((await post(send)).status).toBe(404);
    expect(m.draft).not.toHaveBeenCalled();
    expect(m.send).not.toHaveBeenCalled();
  });
  it("returns V19 AI's draft, or says plainly that V19 AI is unavailable", async () => {
    m.draft.mockResolvedValueOnce({ kind: "drafted", body: "Thanks for writing." });
    expect(await (await post({ action: "draft", leadId: "lead_1" })).json()).toEqual({ ok: true, data: { body: "Thanks for writing." } });
    m.draft.mockResolvedValueOnce({ kind: "ai_unavailable" });
    const res = await post({ action: "draft", leadId: "lead_1" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("v19_ai_unavailable");
    m.draft.mockResolvedValueOnce({ kind: "refused", check: { ok: false, reason: "forbidden_claim", detail: ["sla"] } });
    expect((await post({ action: "draft", leadId: "lead_1" })).status).toBe(422);
  });
  it("sends only the founder's reviewed reply, as the founder, and reports each outcome", async () => {
    m.send.mockResolvedValueOnce({ kind: "sent", marked: true, version: 3 });
    expect(await (await post(send)).json()).toEqual({ ok: true, data: { marked: true, version: 3 } });
    expect(m.send).toHaveBeenCalledWith({ leadId: "lead_1", body: send.body, edited: false, expectedVersion: 2, founderEmail: "founder@example.test" });
    m.send.mockResolvedValueOnce({ kind: "not_sent" });
    expect((await post(send)).status).toBe(502);
    m.send.mockResolvedValueOnce({ kind: "refused", check: { ok: false, reason: "unknown_link", detail: ["https://x.test"] } });
    const refused = await post(send);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ reason: "unknown_link", detail: ["https://x.test"] });
    m.send.mockResolvedValueOnce({ kind: "not_waiting" });
    expect((await post(send)).status).toBe(409);
  });
  it("refuses bad ids, unknown actions, extra fields, oversized bodies and cross-origin calls", async () => {
    expect((await post({ action: "draft", leadId: "../x" })).status).toBe(400);
    expect((await post({ action: "delete", leadId: "lead_1" })).status).toBe(400);
    expect((await post({ ...send, to: "someone@else.test" })).status).toBe(400);
    expect((await post("x".repeat(7_000))).status).toBe(413);
    m.sameOrigin = false;
    expect((await post(send)).status).toBe(403);
    expect(m.send).not.toHaveBeenCalled();
  });
});
