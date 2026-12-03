import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), assemble: vi.fn(), zip: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/releaseops/releaseEvidenceService", () => ({
  EVIDENCE_REPO: /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/, EVIDENCE_SHA: /^[0-9a-fA-F]{40}$/,
  assembleReleaseEvidence: m.assemble, releaseEvidenceZip: m.zip,
}));

const sha = "a".repeat(40);
const req = (query: string) => new NextRequest(`https://app.test/api/desktop/releases/evidence-pack${query}`);

beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue({ userId: "u1", organizationId: "org1" });
  m.assemble.mockResolvedValue({ fileBase: `v19-evidence-acme-web-${sha.slice(0, 12)}`, digest: "d".repeat(64), signature: { jws: "x" }, pack: { subject: { commitSha: sha }, summary: { deployments: 1 }, gaps: [] } });
  m.zip.mockResolvedValue(Buffer.from("PK zip"));
  m.audit.mockResolvedValue(undefined);
});

describe("desktop release evidence pack", () => {
  it("needs a desktop session", async () => {
    const { GET } = await import("../route");
    m.resolve.mockResolvedValueOnce(null);
    expect((await GET(req(`?repository=acme/web&commit=${sha}`))).status).toBe(401);
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false }));
  });
  it("needs a repository and a full commit", async () => {
    const { GET } = await import("../route");
    expect((await GET(req("?repository=acme/web&commit=abc"))).status).toBe(400);
    expect(m.assemble).not.toHaveBeenCalled();
  });
  it("returns the signed zip for the session's workspace and audits the export", async () => {
    const { GET } = await import("../route");
    const res = await GET(req(`?repository=acme/web&commit=${sha}`));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(m.assemble).toHaveBeenCalledWith("org1", "acme/web", sha);
    expect(body.data.filename).toMatch(/\.zip$/);
    expect(Buffer.from(body.data.base64, "base64").toString()).toBe("PK zip");
    expect(body.data.signed).toBe(true);
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "audit.export", detail: expect.objectContaining({ surface: "desktop", format: "zip", signed: true }) }));
  });
  it("still answers when the audit write fails, and says unavailable when evidence can't be read", async () => {
    const { GET } = await import("../route");
    m.audit.mockRejectedValueOnce(new Error("down"));
    expect((await GET(req(`?repository=acme/web&commit=${sha}`))).status).toBe(200);
    m.assemble.mockRejectedValueOnce(new Error("db"));
    expect((await GET(req(`?repository=acme/web&commit=${sha}`))).status).toBe(503);
  });
});
