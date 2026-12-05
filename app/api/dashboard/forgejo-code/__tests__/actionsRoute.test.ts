import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(async (): Promise<Record<string, unknown>> => ({ isAuthenticated: true, organizationId: "o", userId: "u1", roles: ["admin"], displayName: "Sam" })),
  dispatch: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  log: vi.fn(async (): Promise<unknown> => ({ ok: true, text: "line 1\nline 2\n" })),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/integrations/forgejo/forgejoActions", () => ({ dispatchWorkflowFromV19: m.dispatch, readJobLogText: m.log }));

import { GET, POST } from "../actions/route";

const post = (body: unknown) => new NextRequest("https://visionxixlabs.com/api/dashboard/forgejo-code/actions", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const get = (query: string) => new NextRequest(`https://visionxixlabs.com/api/dashboard/forgejo-code/actions?${query}`);
beforeEach(() => { vi.clearAllMocks(); });

describe("POST /api/dashboard/forgejo-code/actions", () => {
  it("runs a workflow with inputs as text", async () => {
    const res = await POST(post({ repository: "acme/api", workflow: "ci.yml", ref: "main", inputs: { suite: "payments", dry: true, n: 3 } }));
    expect(res.status).toBe(200);
    expect(m.dispatch).toHaveBeenCalledWith({ organizationId: "o", userId: "u1", userName: "Sam", repository: "acme/api", workflow: "ci.yml", ref: "main", inputs: { suite: "payments", dry: "true", n: "3" } });
  });
  it("needs a role that can apply changes", async () => {
    m.ctx.mockResolvedValueOnce({ isAuthenticated: true, organizationId: "o", userId: "u2", roles: ["viewer"], displayName: "Vi" });
    expect((await POST(post({ repository: "acme/api", workflow: "ci.yml", ref: "main" }))).status).toBe(403);
    expect(m.dispatch).not.toHaveBeenCalled();
  });
  it("rejects bad payloads and maps errors", async () => {
    expect((await POST(post({ repository: "acme/api", workflow: "", ref: "main" }))).status).toBe(400);
    expect((await POST(post({ repository: "acme/api", workflow: "ci.yml", ref: "main", inputs: ["x"] }))).status).toBe(400);
    expect((await POST(post({ repository: "acme/api", workflow: "ci.yml", ref: "main", inputs: { "bad key": "x" } }))).status).toBe(400);
    expect((await POST(post({ repository: "acme/api", workflow: "ci.yml", ref: "main", inputs: { a: { nested: 1 } } }))).status).toBe(400);
    m.dispatch.mockResolvedValueOnce({ ok: false, error: "workflow_not_found" });
    const missing = await POST(post({ repository: "acme/api", workflow: "x.yml", ref: "main" }));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ ok: false, error: "workflow_not_found" });
  });
});

describe("GET /api/dashboard/forgejo-code/actions", () => {
  it("downloads a job's raw log as plain text", async () => {
    const res = await GET(get("repository=acme/api&job=32"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="acme-api-job-32.log"');
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe("line 1\nline 2\n");
    expect(m.log).toHaveBeenCalledWith("o", "acme", "api", 32);
  });
  it("needs a session and valid ids, and maps missing or huge logs", async () => {
    m.ctx.mockResolvedValueOnce({ isAuthenticated: false });
    expect((await GET(get("repository=acme/api&job=32"))).status).toBe(401);
    expect((await GET(get("repository=acme/api&job=0"))).status).toBe(400);
    expect((await GET(get("repository=acme&job=3"))).status).toBe(400);
    m.log.mockResolvedValueOnce({ ok: false, error: "log_not_found" });
    expect((await GET(get("repository=acme/api&job=3"))).status).toBe(404);
    m.log.mockResolvedValueOnce({ ok: false, error: "log_too_large" });
    expect((await GET(get("repository=acme/api&job=3"))).status).toBe(413);
  });
});
