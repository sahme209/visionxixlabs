import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  audit: vi.fn(async (): Promise<boolean> => true),
  pending: vi.fn(async (): Promise<Array<{ repositoryFullName: string; commitSha: string }>> => []),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: vi.fn(async () => [
    { id: "repo1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" },
    { id: "repo2", remoteOwner: "acme", remoteName: "web", remoteUrl: "https://code.example.com/acme/web.git" },
  ]) },
  deployApprovalRequest: { findMany: m.pending },
} }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(async () => ({ baseUrl: "https://code.example.com", token: "tok" })) }));
vi.mock("../forgejoMergeApprovals", () => ({ MERGE_APPROVAL_KIND: "merge", mergeApprovalSubject: (o: string, n: string) => `forgejo:${o}/${n}`, v19ApprovedEnvironmentsFor: vi.fn(async () => []) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { loadRepositoryInsights, loadWorkspaceBoard, loadWorkspaceQueue } from "../forgejoWorkspace";
import { MERGE_CHECK_CONTEXT } from "../mergeCheck";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sha = (c: string) => c.repeat(40);
const pull = (repo: string, number: number, over: Record<string, unknown> = {}) => ({
  number, title: `PR ${number}`, body: "", state: "open", merged: false, html_url: `https://code.example.com/acme/${repo}/pulls/${number}`, user: { login: "lee" },
  head: { ref: `b${number}`, sha: sha(String(number)) }, base: { ref: "main" }, labels: [], created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-04T00:00:00Z", ...over,
});

function server(opts: { webDown?: boolean } = {}) {
  const fetchImpl = vi.fn(async (url: URL | string) => {
    const u = new URL(String(url));
    const path = u.pathname;
    if (opts.webDown && path.startsWith("/api/v1/repos/acme/web")) return new Response(null, { status: 500 });
    if (path === "/api/v1/repos/acme/api/pulls") {
      if (u.searchParams.get("state") === "closed") return json(u.searchParams.get("page") === "1" ? [pull("api", 9, { state: "closed", merged: true, merged_at: "2026-12-03T00:00:00Z", created_at: "2026-12-02T00:00:00Z" })] : []);
      return json(u.searchParams.get("page") === "1" ? [pull("api", 1), pull("api", 2)] : []);
    }
    if (path === "/api/v1/repos/acme/web/pulls") return json([pull("web", 3, { draft: true })]);
    if (path === `/api/v1/repos/acme/api/commits/${sha("1")}/status`) return json({ statuses: [{ context: MERGE_CHECK_CONTEXT, status: "success", description: "ok" }] });
    if (path === `/api/v1/repos/acme/api/commits/${sha("2")}/status`) return json({ statuses: [{ context: MERGE_CHECK_CONTEXT, status: "failure", description: "needs approval" }] });
    if (path.endsWith("/status")) return json({ statuses: [] });
    if (path === "/api/v1/repos/acme/api/pulls/9/reviews") return json([{ id: 1, user: { login: "dana" }, state: "APPROVED", submitted_at: "2026-12-02T03:00:00Z" }]);
    if (path.endsWith("/reviews")) return json([]);
    if (path === "/api/v1/repos/acme/api" || path === "/api/v1/repos/acme/web") return json({ name: path.split("/").pop(), full_name: path.slice(14), html_url: "https://code.example.com/x", default_branch: "main" });
    if (path.endsWith("/issues")) return json(u.searchParams.get("state") === "open" && u.searchParams.get("page") === "1" ? [{ number: 4, title: "Bug", body: "", state: "open", labels: [], user: { login: "lee" }, assignees: null, milestone: null, comments: 0, html_url: `https://code.example.com${path}/4`, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" }] : []);
    if (path.endsWith("/milestones")) return json([]);
    return new Response(null, { status: 404 });
  });
  return fetchImpl as unknown as typeof fetch;
}

beforeEach(() => { vi.clearAllMocks(); });

describe("loadWorkspaceQueue", () => {
  it("reads every registered repository and matches pending V19 approvals by exact head commit", async () => {
    m.pending.mockResolvedValueOnce([{ repositoryFullName: "forgejo:acme/api", commitSha: sha("2") }]);
    const result = await loadWorkspaceQueue("o", new Date("2026-12-05T00:00:00Z"), server());
    expect(result?.repositories).toBe(2);
    const where = (m.pending.mock.calls[0] as unknown as [{ where: Record<string, unknown> }])[0].where;
    expect(where).toMatchObject({ organizationId: "o", kind: "merge", status: "pending" });
    const placed = Object.fromEntries(result!.queue.buckets.flatMap((bucket) => bucket.items.map((item) => [`${item.repository.name}#${item.pull.number}`, bucket.id])));
    expect(placed).toEqual({ "api#1": "ready", "api#2": "needs_approval", "web#3": "draft" });
  });
  it("names a repository the server didn't answer for instead of failing the whole queue", async () => {
    const result = await loadWorkspaceQueue("o", new Date("2026-12-05T00:00:00Z"), server({ webDown: true }));
    expect(result?.unreachable).toEqual(["acme/web"]);
    expect(result?.queue.total).toBe(2);
  });
});

describe("loadRepositoryInsights", () => {
  it("combines closed and open pull requests and samples first reviews", async () => {
    const result = await loadRepositoryInsights("o", "acme", "api", new Date("2026-12-05T00:00:00Z"), server());
    if (!result.ok) throw new Error(result.error);
    expect(result.data.read).toBe(3);
    expect(result.data.insights).toMatchObject({ merged: 1, medianHoursToMerge: 24, medianHoursToFirstReview: 3, open: 2, reviewedBeforeMerge: { reviewed: 1, sampled: 1 } });
  });
  it("refuses repositories that aren't registered", async () => {
    expect(await loadRepositoryInsights("o", "acme", "other", new Date(), server())).toEqual({ ok: false, error: "repository_not_registered" });
  });
});

describe("loadWorkspaceBoard", () => {
  it("tags each card with its repository and can narrow to one", async () => {
    const all = await loadWorkspaceBoard("o", [], server());
    expect(all?.cards.map((card) => `${card.repository}#${card.issue.number}`)).toEqual(["acme/api#4", "acme/web#4"]);
    const one = await loadWorkspaceBoard("o", ["ACME/web"], server());
    expect(one?.repositories).toEqual(["acme/web"]);
  });
});
