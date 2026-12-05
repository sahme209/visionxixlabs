import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(async (): Promise<Record<string, unknown>> => ({ isAuthenticated: true, organizationId: "o", userId: "u1", roles: ["admin"], displayName: "Sam" })),
  del: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  restore: vi.fn(async (): Promise<unknown> => ({ ok: true })),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/integrations/forgejo/forgejoHistory", () => ({ deleteBranchFromV19: m.del, restoreBranchFromV19: m.restore }));

import { POST } from "../branch/route";

const SHA = "c".repeat(40);
const post = (body: unknown) => new NextRequest("https://visionxixlabs.com/api/dashboard/forgejo-code/branch", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
beforeEach(() => { vi.clearAllMocks(); });

describe("POST /api/dashboard/forgejo-code/branch", () => {
  it("deletes and restores at the exact SHA", async () => {
    expect((await POST(post({ repository: "acme/api", action: "delete", branch: "feature/y", sha: SHA }))).status).toBe(200);
    expect(m.del).toHaveBeenCalledWith({ organizationId: "o", userId: "u1", repository: "acme/api", branch: "feature/y", sha: SHA });
    expect((await POST(post({ repository: "acme/api", action: "restore", branch: "feature/y", sha: SHA }))).status).toBe(200);
    expect(m.restore).toHaveBeenCalledTimes(1);
  });
  it("needs a role that can apply changes", async () => {
    m.ctx.mockResolvedValueOnce({ isAuthenticated: true, organizationId: "o", userId: "u2", roles: ["viewer"], displayName: "Vi" });
    expect((await POST(post({ repository: "acme/api", action: "delete", branch: "x", sha: SHA }))).status).toBe(403);
    expect(m.del).not.toHaveBeenCalled();
  });
  it("rejects bad payloads and maps refusals", async () => {
    expect((await POST(post({ repository: "acme/api", action: "rename", branch: "x", sha: SHA }))).status).toBe(400);
    expect((await POST(post({ repository: "acme/api", action: "delete", branch: " ", sha: SHA }))).status).toBe(400);
    expect((await POST(post({ repository: "acme/api", action: "delete", branch: "x", sha: "main" }))).status).toBe(400);
    m.del.mockResolvedValueOnce({ ok: false, error: "default_branch" });
    const res = await POST(post({ repository: "acme/api", action: "delete", branch: "main", sha: SHA }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: "default_branch" });
    m.del.mockRejectedValueOnce(new Error("down"));
    expect((await POST(post({ repository: "acme/api", action: "delete", branch: "x", sha: SHA }))).status).toBe(503);
  });
});
