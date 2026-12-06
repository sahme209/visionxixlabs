import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), writes: vi.fn(), token: vi.fn(), rewind: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.session }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: mocks.audit }));
vi.mock("@/lib/axiom/agentRuntime/agentIdentityPolicy", () => ({ readDevBranchWrites: mocks.writes }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", async () => ({ ...await vi.importActual<object>("@/lib/connectors/github/repositoryFullName"), resolveTenantScopedToken: mocks.token }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ rewindBranch: mocks.rewind }));
vi.mock("server-only", () => ({}));

import { parseRewindBody } from "@/lib/axiom/agentRuntime/agentRewind";

const body = { repositoryFullName: "acme/widgets", branch: "v19/add-login", before: "2026-12-06T10:00:00Z" };
const request = (payload: unknown) => new Request("https://visionxixlabs.com/api/desktop/agent/rewind", { method: "POST", body: JSON.stringify(payload), headers: { "content-type": "application/json" } }) as never;

describe("parseRewindBody", () => {
  it("accepts only the Agent's own work branches and a real time", () => {
    expect(parseRewindBody(body)).toEqual({ ok: true, ...body, before: "2026-12-06T10:00:00.000Z" });
    expect(parseRewindBody({ ...body, branch: "main" })).toEqual({ ok: false, error: "rewind_agent_branch_only" });
    expect(parseRewindBody({ ...body, branch: "v19/../main" })).toEqual({ ok: false, error: "rewind_agent_branch_only" });
    expect(parseRewindBody({ ...body, repositoryFullName: "not a repo" })).toEqual({ ok: false, error: "invalid_repository_full_name" });
    expect(parseRewindBody({ ...body, before: "yesterday" })).toEqual({ ok: false, error: "invalid_rewind_point" });
    expect(parseRewindBody(null)).toEqual({ ok: false, error: "invalid_payload" });
  });
});

describe("POST /api/desktop/agent/rewind", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ organizationId: "org-1", userId: "user-1", role: "operator" });
    mocks.writes.mockResolvedValue(true);
    mocks.token.mockResolvedValue({ ok: true, token: "synthetic" });
    mocks.audit.mockResolvedValue(undefined);
  });

  it("rewinds with protected paths refused and records it in the audit log", async () => {
    mocks.rewind.mockResolvedValue({ ok: true, data: { fromSha: "a".repeat(40), toSha: "b".repeat(40), newSha: "c".repeat(40), files: ["src/login.ts"] } });
    const { POST } = await import("../route");
    const response = await POST(request(body));
    expect(response.status).toBe(200);
    const call = mocks.rewind.mock.calls[0][0];
    expect(call).toMatchObject({ owner: "acme", repo: "widgets", branch: "v19/add-login", before: "2026-12-06T10:00:00.000Z" });
    expect(call.refusePath(".github/workflows/ci.yml")).toBe(true);
    expect(call.refusePath("src/app.ts")).toBe(false);
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "agent.code_rewound", subjectId: "acme/widgets@v19/add-login" }));
  });

  it("refuses people who can't write to GitHub, and workspaces with Agent branch writes off", async () => {
    const { POST } = await import("../route");
    mocks.session.mockResolvedValueOnce({ organizationId: "org-1", userId: "user-1", role: "read_only" });
    expect((await POST(request(body))).status).toBe(403);
    mocks.writes.mockResolvedValueOnce(false);
    const off = await POST(request(body));
    expect(off.status).toBe(403);
    expect(await off.json()).toEqual({ ok: false, error: "agent_branch_writes_off" });
    expect(mocks.rewind).not.toHaveBeenCalled();
  });

  it("turns the switch going off mid-rewind into a clear refusal", async () => {
    mocks.rewind.mockResolvedValue({ ok: false, error: "github_write_authority_unavailable" });
    const { POST } = await import("../route");
    const response = await POST(request(body));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ ok: false, error: "agent_branch_writes_off" });
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "agent.code_rewind_refused" }));
  });

  it("refuses main and other non-Agent branches before any GitHub call", async () => {
    const { POST } = await import("../route");
    expect((await POST(request({ ...body, branch: "main" }))).status).toBe(400);
    expect(mocks.token).not.toHaveBeenCalled();
  });
});
