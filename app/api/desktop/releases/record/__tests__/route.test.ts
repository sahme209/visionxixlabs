import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), assemble: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/releaseops/releaseEvidenceService", () => ({
  EVIDENCE_REPO: /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/, EVIDENCE_SHA: /^[0-9a-fA-F]{40}$/,
  assembleReleaseEvidence: m.assemble,
}));

const sha = "a".repeat(40);
const req = (query: string) => new NextRequest(`https://app.test/api/desktop/releases/record${query}`);
const pack = { subject: { organizationId: "org1", repositoryFullName: "acme/web", commitSha: sha }, summary: { deployments: 1 }, approvals: [], deployments: [], checkResults: [], supplyChain: [], artifacts: [], auditIntegrity: null, gaps: ["No SBOM"], auditEvents: [{ kind: "x" }], timeline: [{ at: "t" }] };

beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue({ userId: "u1", organizationId: "org1" });
  m.assemble.mockResolvedValue({ digest: "d".repeat(64), signature: { jws: "x" }, pack });
  m.audit.mockResolvedValue(undefined);
});

describe("desktop release record", () => {
  it("needs a desktop session, never an API key", async () => {
    const { GET } = await import("../route");
    m.resolve.mockResolvedValueOnce(null);
    expect((await GET(req(`?repository=acme/web&commit=${sha}`))).status).toBe(401);
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false, requiredScope: "pipeline:read" }));
  });
  it("needs a repository and a full commit", async () => {
    const { GET } = await import("../route");
    expect((await GET(req("?repository=acme/web&commit=abc"))).status).toBe(400);
    expect(m.assemble).not.toHaveBeenCalled();
  });
  it("returns only what the picture reads, for the session's workspace, and audits the read", async () => {
    const { GET } = await import("../route");
    const res = await GET(req(`?repository=acme/web&commit=${sha}`));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(m.assemble).toHaveBeenCalledWith("org1", "acme/web", sha);
    expect(body.data).toMatchObject({ digest: "d".repeat(64), signed: true, record: { gaps: ["No SBOM"], subject: { commitSha: sha } } });
    expect(body.data.record.auditEvents).toBeUndefined();
    expect(body.data.record.timeline).toBeUndefined();
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "audit.export", detail: expect.objectContaining({ format: "record", surface: "desktop" }) }));
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("still answers when the audit write fails, and says unavailable when the read fails", async () => {
    const { GET } = await import("../route");
    m.audit.mockRejectedValueOnce(new Error("down"));
    expect((await GET(req(`?repository=acme/web&commit=${sha}`))).status).toBe(200);
    m.assemble.mockRejectedValueOnce(new Error("db"));
    expect((await GET(req(`?repository=acme/web&commit=${sha}`))).status).toBe(503);
  });
});
