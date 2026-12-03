import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(async (): Promise<Record<string, unknown>> => ({ isAuthenticated: true, organizationId: "o", userId: "u1", roles: ["member"], displayName: "Sam" })),
  open: vi.fn(async (): Promise<unknown> => ({ ok: true, number: 9 })),
  comment: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  labels: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  thread: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  apply: vi.fn(async (): Promise<unknown> => ({ ok: false, error: "suggestion_outdated" })),
  applyMany: vi.fn(async (): Promise<unknown> => ({ ok: false, error: "suggestions_overlap", commentId: 5 })),
  edit: vi.fn(async (): Promise<unknown> => ({ ok: true, commitSha: null, branch: "edit-x", number: 12 })),
  assignees: vi.fn(async (): Promise<unknown> => ({ ok: true, assignees: ["lee"] })),
  milestone: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  move: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  lineComment: vi.fn(async (): Promise<unknown> => ({ ok: true, reviewId: 4 })),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/integrations/forgejo/forgejoIssues", () => ({ openIssueFromV19: m.open, commentOnIssueFromV19: m.comment, setIssueLabelsFromV19: m.labels, setIssueAssigneesFromV19: m.assignees, setIssueMilestoneFromV19: m.milestone, moveIssueOnBoardFromV19: m.move }));
vi.mock("@/lib/integrations/forgejo/forgejoEditing", () => ({ applySuggestionsFromV19: m.applyMany, editFileFromV19: m.edit, MAX_BATCH_SUGGESTIONS: 20 }));
vi.mock("@/lib/integrations/forgejo/forgejoCode", () => ({ setThreadResolvedFromV19: m.thread, applySuggestionFromV19: m.apply, lineCommentFromV19: m.lineComment }));

import { POST as issues } from "../issues/route";
import { POST as thread } from "../thread/route";
import { POST as suggestion } from "../suggestion/route";
import { POST as edit } from "../edit/route";
import { POST as lineComment } from "../line-comment/route";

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

describe("issue assignees and milestone", () => {
  it("sets assignees and milestones with validated values", async () => {
    const res = await issues(req("issues", { action: "assignees", repository: "acme/api", number: 5, assignees: ["lee", "lee"] }));
    expect(await res.json()).toEqual({ ok: true, data: { assignees: ["lee"] } });
    expect(m.assignees).toHaveBeenCalledWith(expect.objectContaining({ number: 5, assignees: ["lee"] }));
    expect((await issues(req("issues", { action: "assignees", repository: "acme/api", number: 5, assignees: ["bad login"] }))).status).toBe(400);
    expect((await issues(req("issues", { action: "milestone", repository: "acme/api", number: 5, milestoneId: 0 }))).status).toBe(200);
    expect((await issues(req("issues", { action: "milestone", repository: "acme/api", number: 5, milestoneId: -1 }))).status).toBe(400);
    expect((await issues(req("issues", { action: "open", repository: "acme/api", title: "x", assignees: ["lee"], milestoneId: 2 }))).status).toBe(200);
    expect(m.open).toHaveBeenCalledWith(expect.objectContaining({ assignees: ["lee"], milestoneId: 2 }));
  });
});

describe("batch suggestions", () => {
  const items = [{ reviewId: 7, commentId: 4 }, { reviewId: 7, commentId: 5 }];
  it("passes 2 to 20 unique suggestions through and names the blocking comment", async () => {
    const res = await suggestion(req("suggestion", { repository: "acme/api", number: 3, headSha: "a".repeat(40), items }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: "suggestions_overlap", commentId: 5 });
    expect((await suggestion(req("suggestion", { repository: "acme/api", number: 3, headSha: "a".repeat(40), items: [items[0]] }))).status).toBe(400);
    expect((await suggestion(req("suggestion", { repository: "acme/api", number: 3, headSha: "a".repeat(40), items: [items[0], items[0]] }))).status).toBe(400);
    expect(m.applyMany).toHaveBeenCalledTimes(1);
  });
});

describe("edit route", () => {
  const body = { repository: "acme/api", branch: "main", path: "src/a.ts", sha: "c".repeat(40), text: "x\n", message: "", mode: "pull", newBranch: "edit-x" };
  it("opens a pull request for any member", async () => {
    const res = await edit(req("edit", body));
    expect(await res.json()).toEqual({ ok: true, data: { commitSha: null, branch: "edit-x", number: 12 } });
  });
  it("needs a role that can apply changes to commit straight to a branch", async () => {
    expect((await edit(req("edit", { ...body, mode: "commit" }))).status).toBe(403);
    m.ctx.mockResolvedValueOnce({ isAuthenticated: true, organizationId: "o", userId: "u1", roles: ["owner"], displayName: "Sam" });
    expect((await edit(req("edit", { ...body, mode: "commit" }))).status).toBe(200);
  });
  it("rejects bad paths, shas and missing branch names", async () => {
    expect((await edit(req("edit", { ...body, path: "../x" }))).status).toBe(400);
    expect((await edit(req("edit", { ...body, sha: "nope" }))).status).toBe(400);
    expect((await edit(req("edit", { ...body, newBranch: "" }))).status).toBe(400);
    expect(m.edit).not.toHaveBeenCalled();
  });
  it("returns the secret's location", async () => {
    m.edit.mockResolvedValueOnce({ ok: false, error: "secret_in_change", where: ["src/a.ts:1"] });
    const res = await edit(req("edit", body));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ ok: false, error: "secret_in_change", where: ["src/a.ts:1"] });
  });
});

describe("edit route renames and deletes", () => {
  const body = { repository: "acme/api", branch: "main", path: "src/a.ts", sha: "c".repeat(40), text: "x\n", message: "", mode: "pull", newBranch: "edit-x" };
  it("passes a rename and a delete through", async () => {
    expect((await edit(req("edit", { ...body, newPath: "src/b.ts" }))).status).toBe(200);
    expect(m.edit).toHaveBeenLastCalledWith(expect.objectContaining({ path: "src/a.ts", newPath: "src/b.ts" }));
    expect((await edit(req("edit", { ...body, text: undefined, remove: true }))).status).toBe(200);
    expect(m.edit).toHaveBeenLastCalledWith(expect.objectContaining({ remove: true, text: "" }));
  });
  it("drops a rename to the same path", async () => {
    await edit(req("edit", { ...body, newPath: "src/a.ts" }));
    expect(m.edit).toHaveBeenLastCalledWith(expect.not.objectContaining({ newPath: expect.anything() }));
  });
  it("rejects bad new paths, renaming a new file, and deletes without a sha or with a rename", async () => {
    expect((await edit(req("edit", { ...body, newPath: "../x" }))).status).toBe(400);
    expect((await edit(req("edit", { ...body, newPath: 5 }))).status).toBe(400);
    expect((await edit(req("edit", { ...body, newPath: "/" }))).status).toBe(400);
    expect((await edit(req("edit", { ...body, sha: null, newPath: "src/b.ts" }))).status).toBe(400);
    expect((await edit(req("edit", { ...body, sha: null, remove: true }))).status).toBe(400);
    expect((await edit(req("edit", { ...body, remove: true, newPath: "src/b.ts" }))).status).toBe(400);
    expect(m.edit).not.toHaveBeenCalled();
  });
});

describe("board moves", () => {
  it("moves an issue to a known column", async () => {
    expect((await issues(req("issues", { action: "move", repository: "acme/api", number: 5, column: "in_review" }))).status).toBe(200);
    expect(m.move).toHaveBeenCalledWith(expect.objectContaining({ number: 5, column: "in_review", userName: "Sam" }));
  });
  it("rejects unknown columns and passes refusals through", async () => {
    expect((await issues(req("issues", { action: "move", repository: "acme/api", number: 5, column: "backlog" }))).status).toBe(400);
    m.move.mockResolvedValueOnce({ ok: false, error: "issue_not_found" });
    const res = await issues(req("issues", { action: "move", repository: "acme/api", number: 5, column: "done" }));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await res.json()).toEqual({ ok: false, error: "issue_not_found" });
  });
});

describe("line comment ranges", () => {
  const body = { repository: "acme/api", number: 3, headSha: "b".repeat(40), path: "src/a.ts", side: "new", line: 6, body: "Tidy" };
  it("passes a range on the new side", async () => {
    expect((await lineComment(req("line-comment", { ...body, startLine: 4 }))).status).toBe(200);
    expect(m.lineComment).toHaveBeenLastCalledWith(expect.objectContaining({ line: 6, startLine: 4 }));
    await lineComment(req("line-comment", { ...body, startLine: 6 }));
    expect(m.lineComment).toHaveBeenLastCalledWith(expect.not.objectContaining({ startLine: expect.anything() }));
  });
  it("rejects ranges past the line, below 1, fractional or on the old side", async () => {
    for (const over of [{ startLine: 7 }, { startLine: 0 }, { startLine: 2.5 }, { startLine: "4" }, { side: "old", startLine: 4 }]) {
      expect((await lineComment(req("line-comment", { ...body, ...over }))).status).toBe(400);
    }
    expect(m.lineComment).not.toHaveBeenCalled();
  });
});
