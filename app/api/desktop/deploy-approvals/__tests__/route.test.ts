// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), findMany: vi.fn(), groups: vi.fn(), reconcile: vi.fn(async () => new Map()), describe: vi.fn(async () => new Map()) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/db", () => ({ prisma: { deployApprovalRequest: { findMany: m.findMany }, approverGroup: { findMany: m.groups }, orgMembership: { findMany: async () => [{ userId: "u1", role: "owner" }, { userId: "u2", role: "admin" }] }, user: { findUnique: async () => ({ email: "u2@acme.test" }) } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn() }));
vi.mock("@/lib/releaseops/deployRisk", () => ({ deployApprovalsRequired: vi.fn() }));
vi.mock("@/lib/releaseops/approvalQueue", () => ({ reconcileGithubMergeApprovals: m.reconcile, describeQueue: m.describe }));

import { GET, POST } from "../route";

const row = (over: Record<string, unknown>) => ({ id: "r1", environmentId: "prod", repositoryFullName: "acme/web", commitSha: "a".repeat(40), status: "pending", requiredApprovals: 2, approvals: [], createdAt: new Date("2026-12-01T10:00:00Z"), expiresAt: new Date("2099-01-01T00:00:00Z"), kind: "deploy", reason: "Ship the fix", requestedBy: "u1", approverGroupId: null, decidedNote: null, ...over });
const get = (q = "") => GET(new NextRequest(`http://x/api/desktop/deploy-approvals${q}`));

describe("GET /api/desktop/deploy-approvals", () => {
  beforeEach(() => { vi.clearAllMocks(); m.groups.mockResolvedValue([]); });

  it("shows the requester their own requests with progress (1 of 2)", async () => {
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o", role: "member" });
    m.findMany.mockResolvedValue([row({ approvals: [{ userId: "u2", at: "2026-12-01T11:00:00Z", note: "ok" }] })]);
    const body = await (await get()).json();
    expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o", requestedBy: "u1" } }));
    expect(body.data.requests[0]).toMatchObject({ id: "r1", approvals: 1, requiredApprovals: 2, status: "pending", youApproved: false });
  });

  it("tells an approver which requests they already approved, so the app doesn't offer a second vote", async () => {
    m.session.mockResolvedValue({ userId: "u2", organizationId: "o", role: "admin" });
    m.findMany.mockResolvedValue([row({ id: "voted", approvals: [{ userId: "u2", at: "2026-12-01T11:00:00Z" }] }), row({ id: "open" })]);
    const body = await (await get("?for=me")).json();
    expect(body.data.requests.map((r: { id: string; youApproved: boolean }) => [r.id, r.youApproved])).toEqual([["voted", true], ["open", false]]);
  });

  it("closes merged pull requests' requests first and says what each one is", async () => {
    m.session.mockResolvedValue({ userId: "u2", organizationId: "o", role: "admin" });
    m.findMany.mockResolvedValue([row({ id: "pr", kind: "merge", repositoryFullName: "github:acme/web", requestedBy: "github:dana" })]);
    m.describe.mockResolvedValueOnce(new Map([["pr", { requester: "dana on GitHub", automatic: true, pull: { number: 4, title: "Fix", url: "u", author: "dana", targetBranch: "main" } }]]));
    const body = await (await get("?for=me")).json();
    expect(m.reconcile).toHaveBeenCalledWith("o", expect.objectContaining({ withWriters: true }));
    expect(body.data.requests[0]).toMatchObject({ id: "pr", requester: "dana on GitHub", automatic: true, pull: { number: 4 } });
  });

  it("shows the requester why a request was rejected", async () => {
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o", role: "member" });
    m.findMany.mockResolvedValue([row({ status: "rejected", decidedNote: "Wait for the freeze to end" })]);
    const body = await (await get()).json();
    expect(body.data.requests[0].decidedNote).toBe("Wait for the freeze to end");
  });

  it("needs a desktop session", async () => {
    m.session.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
  });
});

describe("POST /api/desktop/deploy-approvals emergency bypass reason", () => {
  beforeEach(() => vi.clearAllMocks());
  it("needs the same 20-character reason as the deploy route", async () => {
    m.session.mockResolvedValue({ userId: "u1", organizationId: "o", role: "owner", capabilities: ["deploy:execute", "deploy:production_bypass"] });
    const post = (reason: string) => POST(new NextRequest("http://x/api/desktop/deploy-approvals", { method: "POST", body: JSON.stringify({ kind: "bypass", environmentId: "prod", repositoryFullName: "acme/web", commitSha: "a".repeat(40), reason }) }));
    const res = await post("fifteen chars!!");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("production_bypass_reason_required");
  });
});
