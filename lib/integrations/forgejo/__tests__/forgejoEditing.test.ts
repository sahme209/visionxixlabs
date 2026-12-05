import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const HEAD = "b".repeat(40);
const BLOB = "c".repeat(40);
const m = vi.hoisted(() => ({
  audit: vi.fn(async (): Promise<boolean> => true),
  marks: vi.fn(async (): Promise<unknown[]> => []),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: vi.fn(async () => [{ id: "repo1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" }]) },
  branchEnvironmentPolicy: { findMany: vi.fn(async () => []) },
  deployApprovalRequest: { findMany: vi.fn(async () => []) },
  environment: { findMany: vi.fn(async () => []) },
  user: { findMany: vi.fn(async () => [{ id: "u1", name: "Sam", email: "sam@acme.test" }]) },
  auditEvent: { findMany: m.marks },
} }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ appUrl: "https://visionxixlabs.com" }) }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(async () => ({ baseUrl: "https://code.example.com", token: "tok" })), recordForgejoCheck: vi.fn() }));
vi.mock("../forgejoMergeApprovals", () => ({ MERGE_APPROVAL_KIND: "merge", mergeApprovalSubject: (o: string, n: string) => `forgejo:${o}/${n}`, v19ApprovedEnvironmentsFor: vi.fn(async () => []) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { applySuggestionsFromV19, editFileFromV19, loadBlame, secretsIn } from "../forgejoEditing";
import type { ForgejoCodeClient } from "../forgejoCodeClient";
import { rangeMarker } from "../suggestions";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const b64 = (text: string) => Buffer.from(text, "utf-8").toString("base64");
const FILE = "export const retries = 3;\nexport const delay = 100;\n";
const suggestion = (line: string) => `**Lee** (via V19):\n\n\`\`\`suggestion\n${line}\n\`\`\``;

function server(opts: { comments?: Array<Record<string, unknown>> } = {}) {
  const writes: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (init?.method && init.method !== "GET") {
      writes.push({ method: init.method, path, body: init.body ? JSON.parse(String(init.body)) : {} });
      if (path === "/api/v1/repos/acme/api/contents") return json({ commit: { sha: "d".repeat(40) } }, 201);
      if (path === "/api/v1/repos/acme/api/pulls") return json({ number: 12, html_url: "https://code.example.com/acme/api/pulls/12" }, 201);
      return json({ id: 1 }, 201);
    }
    if (path === "/api/v1/user") return json({ login: "v19-bot" });
    if (path === "/api/v1/repos/acme/api") return json({ name: "api", full_name: "acme/api", html_url: "https://code.example.com/acme/api", default_branch: "main" });
    if (path === "/api/v1/repos/acme/api/branches") return json([{ name: "main", protected: true }, { name: "feature/retry", protected: false }, { name: "taken", protected: false }]);
    if (path === "/api/v1/repos/acme/api/contents/src") return json([{ type: "file", name: "retry.ts", path: "src/retry.ts", sha: BLOB }, { type: "file", name: "taken.ts", path: "src/taken.ts", sha: "f".repeat(40) }]);
    if (path === "/api/v1/repos/acme/api/contents/src/retry.ts") return json({ type: "file", name: "retry.ts", path: "src/retry.ts", sha: BLOB, size: FILE.length, encoding: "base64", content: b64(FILE) });
    if (path === "/api/v1/repos/acme/api/pulls/3") return json({ number: 3, title: "Retry", body: "", state: "open", merged: false, mergeable: true, html_url: "https://code.example.com/acme/api/pulls/3", user: { login: "dana" }, head: { ref: "feature/retry", sha: HEAD, repo: { full_name: "acme/api" } }, base: { ref: "main" } });
    if (path === "/api/v1/repos/acme/api/pulls/3/reviews/11/comments") return json(opts.comments ?? [
      { id: 21, pull_request_review_id: 11, user: { login: "v19-bot" }, body: suggestion("export const retries = 5;"), path: "src/retry.ts", commit_id: HEAD, position: 1, original_position: 0, created_at: "2026-12-03T00:00:00Z" },
      { id: 22, pull_request_review_id: 11, user: { login: "lee" }, body: suggestion("export const delay = 250;"), path: "src/retry.ts", commit_id: HEAD, position: 2, original_position: 0, created_at: "2026-12-03T00:00:00Z" },
    ]);
    return new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, writes };
}

const who = { organizationId: "o", userId: "u1", userName: "Sam", userEmail: "sam@acme.test", repository: "acme/api" };
const decoded = (write: { body: Record<string, unknown> } | undefined, index = 0) => Buffer.from(String((write?.body.files as Array<{ content: string }>)[index].content), "base64").toString("utf-8");

beforeEach(() => { vi.clearAllMocks(); m.audit.mockResolvedValue(true); m.marks.mockResolvedValue([]); });

describe("secretsIn", () => {
  it("flags only newly added lines that look like secrets", () => {
    expect(secretsIn("a.ts", "", "const k = 'AKIAABCDEFGHIJKLMNOP';\n")).toEqual(["a.ts:1"]);
    expect(secretsIn("a.ts", "const k = 'AKIAABCDEFGHIJKLMNOP';\n", "// note\nconst k = 'AKIAABCDEFGHIJKLMNOP';\n")).toEqual([]);
  });
});

describe("editFileFromV19", () => {
  const edit = { ...who, branch: "feature/retry", path: "src/retry.ts", sha: BLOB, text: "export const retries = 4;\nexport const delay = 100;\n", message: "Tune retries", mode: "commit" as const };

  it("commits to an unprotected branch with the person as author", async () => {
    const s = server();
    const r = await editFileFromV19({ ...edit, fetchImpl: s.fetchImpl });
    expect(r).toEqual({ ok: true, commitSha: "d".repeat(40), branch: "feature/retry", number: null });
    const post = s.writes.find((write) => write.path === "/api/v1/repos/acme/api/contents");
    expect(post?.body).toMatchObject({ branch: "feature/retry", author: { name: "Sam", email: "sam@acme.test" } });
    expect(post?.body.files).toEqual([expect.objectContaining({ operation: "update", path: "src/retry.ts", sha: BLOB })]);
    expect(decoded(post)).toBe(edit.text);
    expect(String(post?.body.message)).toContain("Edited in V19 by Sam.");
    expect((m.audit.mock.calls[0] as unknown[])[1]).toMatchObject({ kind: "forgejo.file_edited" });
  });

  it("opens a pull request on a new branch", async () => {
    const s = server();
    const r = await editFileFromV19({ ...edit, branch: "main", mode: "pull", newBranch: "edit-retry", fetchImpl: s.fetchImpl });
    expect(r).toEqual({ ok: true, commitSha: "d".repeat(40), branch: "edit-retry", number: 12 });
    expect(s.writes.find((write) => write.path.endsWith("/contents"))?.body).toMatchObject({ branch: "main", new_branch: "edit-retry" });
    expect(s.writes.find((write) => write.path.endsWith("/pulls"))?.body).toMatchObject({ base: "main", head: "edit-retry", title: "Tune retries" });
  });

  it("refuses protected branches, stale files, taken names, no-op edits and secrets without writing", async () => {
    const cases: Array<[Partial<typeof edit> & { newBranch?: string }, string]> = [
      [{ branch: "main" }, "branch_protected"],
      [{ branch: "gone" }, "branch_not_found"],
      [{ sha: "e".repeat(40) }, "file_changed"],
      [{ text: FILE }, "nothing_to_change"],
      [{ mode: "pull" as never, newBranch: "taken" }, "branch_exists"],
      [{ sha: null as never }, "file_exists"],
      [{ text: `${FILE}const key = "AKIAABCDEFGHIJKLMNOP";\n` }, "secret_in_change"],
    ];
    for (const [change, error] of cases) {
      const s = server();
      const r = await editFileFromV19({ ...edit, ...change, fetchImpl: s.fetchImpl });
      expect(r).toMatchObject({ ok: false, error });
      expect(s.writes).toEqual([]);
    }
    const s = server();
    expect(await editFileFromV19({ ...edit, text: `${FILE}const key = "AKIAABCDEFGHIJKLMNOP";\n`, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "secret_in_change", where: ["src/retry.ts:3"] });
  });

  it("adds a new file", async () => {
    const s = server();
    const r = await editFileFromV19({ ...edit, path: "docs/new.md", sha: null, text: "# Hello\n", message: "", fetchImpl: s.fetchImpl });
    expect(r).toMatchObject({ ok: true, branch: "feature/retry" });
    const post = s.writes.find((write) => write.path.endsWith("/contents"));
    expect(post?.body.files).toEqual([expect.objectContaining({ operation: "create", path: "docs/new.md" })]);
    expect(String(post?.body.message)).toMatch(/^Add docs\/new\.md\n\nAdded in V19 by Sam\./);
  });
});

describe("editFileFromV19 renames and deletes", () => {
  const base = { ...who, branch: "feature/retry", path: "src/retry.ts", sha: BLOB, text: FILE, message: "", mode: "commit" as const };

  it("renames a file in one commit, keeping its history", async () => {
    const s = server();
    const r = await editFileFromV19({ ...base, newPath: "src/backoff.ts", fetchImpl: s.fetchImpl });
    expect(r).toMatchObject({ ok: true, branch: "feature/retry" });
    const post = s.writes.find((write) => write.path.endsWith("/contents"));
    expect(post?.body.files).toEqual([expect.objectContaining({ operation: "update", path: "src/backoff.ts", from_path: "src/retry.ts", sha: BLOB })]);
    expect(String(post?.body.message)).toMatch(/^Rename src\/retry\.ts to src\/backoff\.ts\n\nRenamed in V19 by Sam\./);
    expect((m.audit.mock.calls[0] as unknown[])[1]).toMatchObject({ kind: "forgejo.file_renamed", detailJson: expect.objectContaining({ newPath: "src/backoff.ts" }) });
  });

  it("refuses to rename onto a file that already exists", async () => {
    const s = server();
    expect(await editFileFromV19({ ...base, newPath: "src/taken.ts", fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "file_exists" });
    expect(s.writes).toEqual([]);
  });

  it("deletes a file, as a pull request when asked", async () => {
    const s = server();
    const r = await editFileFromV19({ ...base, branch: "main", remove: true, text: "", mode: "pull", newBranch: "remove-retry", fetchImpl: s.fetchImpl });
    expect(r).toEqual({ ok: true, commitSha: "d".repeat(40), branch: "remove-retry", number: 12 });
    expect(s.writes.find((write) => write.path.endsWith("/contents"))?.body.files).toEqual([{ operation: "delete", path: "src/retry.ts", sha: BLOB }]);
    expect(String(s.writes.find((write) => write.path.endsWith("/pulls"))?.body.body)).toMatch(/^Deletes `src\/retry\.ts`\./);
    expect((m.audit.mock.calls[0] as unknown[])[1]).toMatchObject({ kind: "forgejo.file_deleted" });
  });

  it("refuses a delete when the file changed or is gone", async () => {
    for (const [change, error] of [[{ sha: "e".repeat(40) }, "file_changed"], [{ path: "src/gone.ts" }, "file_not_editable"], [{ sha: null }, "file_not_editable"]] as const) {
      const s = server();
      expect(await editFileFromV19({ ...base, ...change, remove: true, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error });
      expect(s.writes).toEqual([]);
    }
  });
});

describe("loadBlame across renames", () => {
  const commit = (sha: string, parents: string[] = []) => ({ sha: sha.repeat(40), title: sha, message: sha, authorName: sha, authorLogin: sha, date: null, parents: parents.map((p) => p.repeat(40)) });
  const files: Record<string, string> = {
    [`${"c".repeat(40)}:new.md`]: "one\nTWO\nthree\n",
    [`${"b".repeat(40)}:new.md`]: "one\ntwo\n",
    [`${"a".repeat(40)}:old.md`]: "one\ntwo\n",
  };
  const client = {
    readFile: vi.fn(async (ref: string, path: string) => {
      const text = ref === "main" ? files[`${"c".repeat(40)}:${path}`] : files[`${ref}:${path}`];
      return text === undefined ? null : { kind: "text", text };
    }),
    listCommits: vi.fn(async (ref: string, _limit: number, path: string) => path === "new.md" ? [commit("c", ["b"]), commit("b", ["a"])] : ref === "a".repeat(40) ? [commit("a")] : []),
    getCommitDiff: vi.fn(async (sha: string) => sha === "b".repeat(40) ? "diff --git a/old.md b/new.md\nsimilarity index 100%\nrename from old.md\nrename to new.md\n" : "diff --git a/x b/x\n"),
  } as unknown as ForgejoCodeClient;

  it("follows the rename and blames older lines on the commit that wrote them", async () => {
    const blame = await loadBlame(client, "main", "new.md");
    expect(blame?.renames).toEqual([{ from: "old.md", to: "new.md", commit: expect.objectContaining({ sha: "b".repeat(40) }) }]);
    expect(blame?.lines.map((line) => line.commit?.title)).toEqual(["a", "c", "c"]);
    expect(blame?.truncated).toBe(false);
  });
});

describe("applySuggestionsFromV19", () => {
  const batch = { ...who, number: 3, headSha: HEAD, items: [{ reviewId: 11, commentId: 21 }, { reviewId: 11, commentId: 22 }] };

  it("applies every suggestion in one commit and resolves each conversation", async () => {
    const s = server();
    const r = await applySuggestionsFromV19({ ...batch, fetchImpl: s.fetchImpl });
    expect(r).toEqual({ ok: true, commitSha: "d".repeat(40), applied: 2 });
    const posts = s.writes.filter((write) => write.path.endsWith("/contents"));
    expect(posts).toHaveLength(1);
    expect(decoded(posts[0])).toBe("export const retries = 5;\nexport const delay = 250;\n");
    expect(String(posts[0].body.message)).toContain("Apply 2 suggestions from code review");
    expect(String(posts[0].body.message)).toContain("Suggested in #3 by Lee, lee. Applied in V19 by Sam.");
    const kinds = m.audit.mock.calls.map((call) => (call as unknown[])[1] as { kind: string }).map((row) => row.kind);
    expect(kinds).toEqual(["forgejo.pull_suggestions_applied", "forgejo.pull_thread_resolved", "forgejo.pull_thread_resolved"]);
  });

  it("is all or nothing and names the comment that blocked it", async () => {
    let s = server();
    expect(await applySuggestionsFromV19({ ...batch, headSha: "f".repeat(40), fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "head_changed" });
    s = server();
    expect(await applySuggestionsFromV19({ ...batch, items: [...batch.items, { reviewId: 11, commentId: 99 }], fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "comment_not_found", commentId: 99 });
    s = server({ comments: [
      { id: 21, pull_request_review_id: 11, user: { login: "lee" }, body: suggestion("a"), path: "src/retry.ts", commit_id: HEAD, position: 1, original_position: 0 },
      { id: 22, pull_request_review_id: 11, user: { login: "lee" }, body: suggestion("b"), path: "src/retry.ts", commit_id: HEAD, position: 1, original_position: 0 },
    ] });
    expect(await applySuggestionsFromV19({ ...batch, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "suggestions_overlap", commentId: 22 });
    s = server({ comments: [
      { id: 21, pull_request_review_id: 11, user: { login: "lee" }, body: suggestion("x"), path: "src/retry.ts", commit_id: "a".repeat(40), position: 1, original_position: 0 },
      { id: 22, pull_request_review_id: 11, user: { login: "lee" }, body: suggestion("y"), path: "src/retry.ts", commit_id: HEAD, position: 2, original_position: 0 },
    ] });
    expect(await applySuggestionsFromV19({ ...batch, fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "suggestion_outdated", commentId: 21 });
    expect(s.writes).toEqual([]);
  });

  it("applies a suggestion that spans several lines, and treats a single line inside it as overlapping", async () => {
    const lines = ["export const retries = 3;", "export const delay = 100;"];
    const range = `**Lee** (via V19):\n\n${rangeMarker(1, 2, lines)}\`\`\`suggestion\nexport const settings = { retries: 3, delay: 100 };\n\`\`\``;
    let s = server({ comments: [{ id: 21, pull_request_review_id: 11, user: { login: "v19-bot" }, body: range, path: "src/retry.ts", commit_id: HEAD, position: 2, original_position: 0 }] });
    const r = await applySuggestionsFromV19({ ...batch, items: [{ reviewId: 11, commentId: 21 }], fetchImpl: s.fetchImpl });
    expect(r).toMatchObject({ ok: true, applied: 1 });
    const post = s.writes.find((write) => write.path.endsWith("/contents"));
    expect(decoded(post)).toBe("export const settings = { retries: 3, delay: 100 };\n");
    expect(String(post?.body.message)).toContain("src/retry.ts:1-2");
    s = server({ comments: [
      { id: 21, pull_request_review_id: 11, user: { login: "v19-bot" }, body: range, path: "src/retry.ts", commit_id: HEAD, position: 2, original_position: 0 },
      { id: 22, pull_request_review_id: 11, user: { login: "lee" }, body: suggestion("export const retries = 9;"), path: "src/retry.ts", commit_id: HEAD, position: 1, original_position: 0 },
    ] });
    expect(await applySuggestionsFromV19({ ...batch, fetchImpl: s.fetchImpl })).toMatchObject({ ok: false, error: "suggestions_overlap" });
    expect(s.writes).toEqual([]);
  });
});
