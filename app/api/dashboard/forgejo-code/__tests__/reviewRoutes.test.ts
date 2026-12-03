import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(async (): Promise<Record<string, unknown>> => ({ isAuthenticated: true, organizationId: "o", userId: "u1", roles: ["member"], displayName: "Sam" })),
  open: vi.fn(async (): Promise<unknown> => ({ ok: true, number: 9 })),
  comment: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  labels: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  thread: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  apply: vi.fn(async (): Promise<unknown> => ({ ok: false, error: "suggestion_outdated" })),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/integrations/forgejo/forgejoIssues", () => ({ openIssueFromV19: m.open, commentOnIssueFromV19: m.comment, setIssueLabelsFromV19: m.labels }));
vi.mock("@/lib/integrations/forgejo/forgejoCode", () => ({ setThreadResolvedFromV19: m.thread, applySuggestionFromV19: m.apply }));

import { POST as issues } from "../issues/route";
import { POST as thread } from "../thread/route";
import { POST as suggestion } from "../suggestion/route";

const req = (path: string, body: unknown) => new NextRequest(`https://visionxixlabs.com/api/dashboard/forgejo-code/${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => vi.clearAllMocks());

describe("issues route", () => {
  it("opens an issue for any member, with the user's name", async () => {
    const res = await issues(req("issues", { action: "open", repository: "acme/api", title: " Wrong currency ", body: "x", labels: ["bug"] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, data: { number: 9 } });
    expect(m.open).toHaveBeenCalledWith(expect.objectContaining({ userName: "Sam", title: "Wrong currency", labels: ["bug"], repository: "acme/api" }));
  });
  it("rejects unknown actions, empty comments and bad labels", async () => {
    expect((await issues(req("issues", { action: "delete", repository: "acme/api" }))).status).toBe(400);
    expect((await issues(req("issues", { action: "comment", repository: "acme/api", number: 5, body: "  " }))).status).toBe(400);
    expect((await issues(req("issues", { action: "labels", repository: "acme/api", number: 5, labels: [1] }))).status).toBe(400);
    expect((await issues(req("issues", { action: "comment", repository: "acme/api", number: 5, body: "", state: "merged" }))).status).toBe(400);
  });
  it("allows closing without a comment", async () => {
    expect((await issues(req("issues", { action: "comment", repository: "acme/api", number: 5, body: "", state: "closed" }))).status).toBe(200);
    expect(m.comment).toHaveBeenCalledWith(expect.objectContaining({ number: 5, state: "closed" }));
  });
  it("needs a signed-in workspace member", async () => {
    m.ctx.mockResolvedValueOnce({ isAuthenticated: false, roles: [] });
    expect((await issues(req("issues", { action: "open", repository: "acme/api", title: "x" }))).status).toBe(401);
  });
});

describe("thread and suggestion routes", () => {
  it("resolves with exact ids", async () => {
    expect((await thread(req("thread", { repository: "acme/api", number: 3, reviewId: 7, rootId: 4, resolved: true }))).status).toBe(200);
    expect(m.thread).toHaveBeenCalledWith(expect.objectContaining({ reviewId: 7, rootId: 4, resolved: true }));
    expect((await thread(req("thread", { repository: "acme/api", number: 3, reviewId: 7, rootId: 4, resolved: "yes" }))).status).toBe(400);
  });
  it("passes refusals through with a conflict status", async () => {
    const res = await suggestion(req("suggestion", { repository: "acme/api", number: 3, headSha: "a".repeat(40), reviewId: 7, commentId: 4 }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: "suggestion_outdated" });
    expect((await suggestion(req("suggestion", { repository: "acme/api", number: 3, headSha: "nope", reviewId: 7, commentId: 4 }))).status).toBe(400);
  });
});
