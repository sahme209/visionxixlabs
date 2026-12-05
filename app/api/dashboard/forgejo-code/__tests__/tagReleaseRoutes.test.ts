import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(async (): Promise<Record<string, unknown>> => ({ isAuthenticated: true, organizationId: "o", userId: "u1", roles: ["admin"], displayName: "Sam" })),
  tag: vi.fn(async (): Promise<unknown> => ({ ok: true, sha: "c".repeat(40) })),
  notes: vi.fn(async (): Promise<unknown> => ({ ok: true, notes: "## What's changed", previousTag: "v1.0.0" })),
  create: vi.fn(async (): Promise<unknown> => ({ ok: true, id: 4 })),
  change: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  branch: vi.fn(async (): Promise<unknown> => ({ ok: true, sha: "d".repeat(40) })),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/integrations/forgejo/forgejoReleases", () => ({ createTagFromV19: m.tag, draftReleaseNotes: m.notes, createReleaseFromV19: m.create, changeReleaseFromV19: m.change, createBranchFromV19: m.branch }));
vi.mock("@/lib/integrations/forgejo/forgejoHistory", () => ({ deleteBranchFromV19: vi.fn(), restoreBranchFromV19: vi.fn() }));

import { POST as tagPost } from "../tag/route";
import { POST as releasePost } from "../release/route";
import { POST as branchPost } from "../branch/route";

const req = (path: string, body: unknown) => new NextRequest(`https://visionxixlabs.com/api/dashboard/forgejo-code/${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const who = { organizationId: "o", userId: "u1", repository: "acme/api" };
beforeEach(() => { vi.clearAllMocks(); });

describe("POST tag", () => {
  it("creates a tag and maps refusals", async () => {
    const res = await tagPost(req("tag", { repository: "acme/api", tag: " v1.1.0 ", target: "main", message: "Notes" }));
    expect(res.status).toBe(200);
    expect(m.tag).toHaveBeenCalledWith({ ...who, tag: "v1.1.0", target: "main", message: "Notes" });
    expect((await tagPost(req("tag", { repository: "acme/api", tag: "", target: "main" }))).status).toBe(400);
    m.tag.mockResolvedValueOnce({ ok: false, error: "tag_exists" });
    expect((await tagPost(req("tag", { repository: "acme/api", tag: "v1", target: "main" }))).status).toBe(409);
    m.tag.mockResolvedValueOnce({ ok: false, error: "invalid_name" });
    expect((await tagPost(req("tag", { repository: "acme/api", tag: "v 1", target: "main" }))).status).toBe(422);
    m.tag.mockRejectedValueOnce(new Error("down"));
    expect((await tagPost(req("tag", { repository: "acme/api", tag: "v1", target: "main" }))).status).toBe(503);
  });
  it("needs a role that can apply changes", async () => {
    m.ctx.mockResolvedValueOnce({ isAuthenticated: true, organizationId: "o", userId: "u2", roles: ["viewer"], displayName: "Vi" });
    expect((await tagPost(req("tag", { repository: "acme/api", tag: "v1", target: "main" }))).status).toBe(403);
    expect(m.tag).not.toHaveBeenCalled();
  });
});

describe("POST release", () => {
  it("generates notes, creates, publishes and deletes", async () => {
    const notes = await releasePost(req("release", { repository: "acme/api", action: "notes", tag: "v1.1.0", target: "main", prerelease: true }));
    expect(await notes.json()).toEqual({ ok: true, notes: "## What's changed", previousTag: "v1.0.0" });
    expect(m.notes).toHaveBeenCalledWith({ ...who, tag: "v1.1.0", target: "main", prerelease: true });
    const created = await releasePost(req("release", { repository: "acme/api", action: "create", tag: "v1.1.0", target: "main", name: "One", body: "b", draft: "yes", prerelease: true }));
    expect(await created.json()).toEqual({ ok: true, id: 4 });
    expect(m.create).toHaveBeenCalledWith({ ...who, tag: "v1.1.0", target: "main", name: "One", body: "b", draft: false, prerelease: true });
    expect((await releasePost(req("release", { repository: "acme/api", action: "publish", id: 4 }))).status).toBe(200);
    expect(m.change).toHaveBeenCalledWith({ ...who, id: 4, action: "publish" });
    expect((await releasePost(req("release", { repository: "acme/api", action: "delete", id: 4 }))).status).toBe(200);
  });
  it("rejects bad payloads and maps refusals", async () => {
    expect((await releasePost(req("release", { repository: "acme/api", action: "edit", id: 4 }))).status).toBe(400);
    expect((await releasePost(req("release", { repository: "acme/api", action: "publish", id: 1.5 }))).status).toBe(400);
    expect((await releasePost(req("release", { repository: "acme/api", action: "create", tag: "v1", target: "" }))).status).toBe(400);
    m.create.mockResolvedValueOnce({ ok: false, error: "release_exists" });
    expect((await releasePost(req("release", { repository: "acme/api", action: "create", tag: "v1", target: "main" }))).status).toBe(409);
    m.change.mockResolvedValueOnce({ ok: false, error: "release_not_found" });
    expect((await releasePost(req("release", { repository: "acme/api", action: "delete", id: 9 }))).status).toBe(404);
    m.notes.mockRejectedValueOnce(new Error("down"));
    expect((await releasePost(req("release", { repository: "acme/api", action: "notes", tag: "v1", target: "main" }))).status).toBe(503);
  });
});

describe("POST branch create", () => {
  it("creates a branch from a ref", async () => {
    const res = await branchPost(req("branch", { repository: "acme/api", action: "create", branch: "release/1.1", from: "v1.1.0" }));
    expect(await res.json()).toEqual({ ok: true, sha: "d".repeat(40) });
    expect(m.branch).toHaveBeenCalledWith({ ...who, branch: "release/1.1", from: "v1.1.0" });
    expect((await branchPost(req("branch", { repository: "acme/api", action: "create", branch: "x", from: "" }))).status).toBe(400);
    m.branch.mockResolvedValueOnce({ ok: false, error: "branch_exists" });
    expect((await branchPost(req("branch", { repository: "acme/api", action: "create", branch: "main", from: "main" }))).status).toBe(409);
    m.branch.mockResolvedValueOnce({ ok: false, error: "ref_not_found" });
    expect((await branchPost(req("branch", { repository: "acme/api", action: "create", branch: "y", from: "nope" }))).status).toBe(404);
  });
});
