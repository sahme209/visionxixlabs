import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({ audit: vi.fn(async (): Promise<boolean> => true) }));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: vi.fn(async () => [{ id: "repo1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" }]) },
} }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ appUrl: "https://visionxixlabs.com" }) }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(async () => ({ baseUrl: "https://code.example.com", token: "tok" })), recordForgejoCheck: vi.fn() }));
vi.mock("../forgejoMergeApprovals", () => ({ MERGE_APPROVAL_KIND: "merge", mergeApprovalSubject: (o: string, n: string) => `forgejo:${o}/${n}`, v19ApprovedEnvironmentsFor: vi.fn(async () => []) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { loadBoard, moveIssueOnBoardFromV19 } from "../forgejoIssues";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const issue = (number: number, state: "open" | "closed", labels: Array<{ id: number; name: string }> = []) => ({
  number, title: `Issue ${number}`, body: "", state, labels: labels.map((label) => ({ ...label, color: "ee0701" })), user: { login: "lee" }, assignees: null, milestone: null, comments: 0,
  html_url: `https://code.example.com/acme/api/issues/${number}`, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
});

function server(opts: { issue?: ReturnType<typeof issue>; labels?: Array<{ id: number; name: string }> } = {}) {
  const writes: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  let labels = opts.labels ?? [{ id: 1, name: "bug" }];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    const path = u.pathname;
    if (init?.method && init.method !== "GET") {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      writes.push({ method: init.method, path, body });
      if (init.method === "POST" && path.endsWith("/labels")) { labels = [...labels, { id: 50, name: body.name }]; return json({ id: 50, name: body.name, color: body.color }, 201); }
      return json({}, 200);
    }
    if (path === "/api/v1/repos/acme/api") return json({ name: "api", full_name: "acme/api", html_url: "https://code.example.com/acme/api", default_branch: "main" });
    if (path === "/api/v1/repos/acme/api/issues/5") return json(opts.issue ?? issue(5, "open", [{ id: 1, name: "bug" }]));
    if (path === "/api/v1/repos/acme/api/labels") return json(labels.map((label) => ({ ...label, color: "ee0701", description: "" })));
    if (path === "/api/v1/repos/acme/api/milestones") return json([]);
    if (path === "/api/v1/repos/acme/api/pulls") return json([{ number: 3, title: "Fix totals", body: "Fixes #7", state: "open", merged: false, html_url: "https://code.example.com/acme/api/pulls/3", user: { login: "dana" }, head: { ref: "fix", sha: "b".repeat(40) }, base: { ref: "main" }, labels: [] }]);
    if (path === "/api/v1/repos/acme/api/issues") {
      if (u.searchParams.get("state") === "closed") return json([issue(4, "closed", [{ id: 2, name: "status/in-progress" }])]);
      return json(u.searchParams.get("page") === "1" ? [issue(5, "open", [{ id: 3, name: "status/in-progress" }]), issue(6, "open"), issue(7, "open")] : []);
    }
    return new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, writes };
}

const who = { organizationId: "o", userId: "u1", userName: "Sam", repository: "acme/api" };
beforeEach(() => { vi.clearAllMocks(); });

describe("loadBoard", () => {
  it("places issues by status label, open pull request and state", async () => {
    const s = server();
    const r = await loadBoard("o", "acme", "api", null, s.fetchImpl);
    if (!r.ok) throw new Error(r.error);
    expect(r.data.cards.map((card) => [card.issue.number, card.column, card.automatic])).toEqual([[5, "in_progress", false], [6, "todo", true], [7, "in_review", true], [4, "done", false]]);
    expect(r.data.cards[2].pulls).toEqual([{ number: 3, title: "Fix totals" }]);
    expect(r.data.more).toBe(false);
  });
});

describe("moveIssueOnBoardFromV19", () => {
  it("creates the column's label the first time and sets it, keeping other labels", async () => {
    const s = server();
    expect(await moveIssueOnBoardFromV19({ ...who, number: 5, column: "in_review", fetchImpl: s.fetchImpl })).toEqual({ ok: true });
    expect(s.writes[0]).toMatchObject({ method: "POST", path: "/api/v1/repos/acme/api/labels", body: { name: "status/in-review" } });
    expect(s.writes[1]).toMatchObject({ method: "PUT", path: "/api/v1/repos/acme/api/issues/5/labels", body: { labels: [1, 50] } });
    expect(s.writes).toHaveLength(2);
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.issue_moved", detailJson: { number: 5, from: "todo", to: "in_review" } }));
  });

  it("closes the issue for Done and reopens it when it leaves Done", async () => {
    let s = server({ issue: issue(5, "open", [{ id: 1, name: "bug" }, { id: 3, name: "status/in-progress" }]), labels: [{ id: 1, name: "bug" }, { id: 3, name: "status/in-progress" }] });
    await moveIssueOnBoardFromV19({ ...who, number: 5, column: "done", fetchImpl: s.fetchImpl });
    expect(s.writes.map((write) => [write.method, write.path, write.body])).toEqual([
      ["PUT", "/api/v1/repos/acme/api/issues/5/labels", { labels: [1] }],
      ["PATCH", "/api/v1/repos/acme/api/issues/5", { state: "closed" }],
    ]);
    s = server({ issue: issue(5, "closed", [{ id: 1, name: "bug" }]), labels: [{ id: 1, name: "bug" }, { id: 3, name: "status/in-progress" }] });
    await moveIssueOnBoardFromV19({ ...who, number: 5, column: "in_progress", fetchImpl: s.fetchImpl });
    expect(s.writes.map((write) => [write.method, write.body])).toEqual([["PUT", { labels: [1, 3] }], ["PATCH", { state: "open" }]]);
  });

  it("reports a missing issue without writing", async () => {
    const s = server();
    expect(await moveIssueOnBoardFromV19({ ...who, number: 99, column: "done", fetchImpl: s.fetchImpl })).toEqual({ ok: false, error: "issue_not_found" });
    expect(s.writes).toEqual([]);
  });
});
