import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  resolveRequestDesktopSession: vi.fn(),
  findEnvironment: vi.fn(),
  findMany: vi.fn(async () => [] as unknown[]),
  upsert: vi.fn(async (args: { create: Record<string, unknown> }) => ({ id: "st_1", ...args.create })),
  deleteMany: vi.fn(async () => ({ count: 1 })),
  recordAudit: vi.fn(async (_repo: unknown, _input: { kind: string; organizationId: string }) => true),
}));

vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.resolveRequestDesktopSession }));
vi.mock("@/lib/db", () => {
  const tx = {
    $queryRaw: async (sql: TemplateStringsArray) => sql.join("").includes("OrgMembership")
      ? [{ organizationId: "org-1", userId: "user-1", role: "admin", acceptedAt: new Date() }]
      : sql.join("").includes("DesktopSessionRecord")
      ? [{ id: "sess-1", organizationId: "org-1", userId: "user-1", live: true, expiresAt: new Date(Date.now() + 60000) }]
      : [{ live: true }],
    durableAgentWorkflow: { findMany: async () => [] },
    environment: { findUnique: mocks.findEnvironment },
    serviceDeploymentTarget: { findMany: mocks.findMany, upsert: mocks.upsert, deleteMany: mocks.deleteMany },
  };
  return { prisma: { ...tx, $transaction: async <T>(fn: (value: typeof tx) => Promise<T>) => fn(tx) } };
});
vi.mock("@/lib/releaseops/auditEventResponder", async () => {
  const actual = await vi.importActual<typeof import("@/lib/releaseops/auditEventResponder")>("@/lib/releaseops/auditEventResponder");
  return { ...actual, appendAuditEvent: mocks.recordAudit };
});

const URL_BASE = "https://visionxixlabs.com/api/desktop/environments/service-targets";
const session = { id: "sess-1", userId: "user-1", organizationId: "org-1", credentialKind: "desktop_session" as const };
const VALID = { environmentId: "env_1", repositoryFullName: "acme/checkout", roleArn: "arn:aws:iam::123456789012:role/v19-deploy", region: "us-east-1", ecsCluster: "prod", ecsService: "checkout", containerName: "app", imageRepository: "123456789012.dkr.ecr.us-east-1.amazonaws.com/checkout" };
const post = (body: object) => new NextRequest(URL_BASE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("service targets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveRequestDesktopSession.mockResolvedValue(session);
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-1", name: "Production" });
  });

  it("requires a desktop session with policy:manage to change targets", async () => {
    mocks.resolveRequestDesktopSession.mockResolvedValue(undefined);
    const { POST } = await import("../route");
    expect((await POST(post(VALID))).status).toBe(401);
    expect(mocks.resolveRequestDesktopSession).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredCapability: "policy:manage", allowApiKey: false }));
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("refuses another workspace's environment", async () => {
    mocks.findEnvironment.mockResolvedValue({ id: "env_1", organizationId: "org-2", name: "Theirs" });
    const { POST, GET } = await import("../route");
    expect((await POST(post(VALID))).status).toBe(404);
    expect((await GET(new NextRequest(`${URL_BASE}?environmentId=env_1`))).status).toBe(404);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("validates before writing", async () => {
    const { POST } = await import("../route");
    const res = await POST(post({ ...VALID, imageRepository: "ghcr.io/acme/app:latest" }));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("image_repository_invalid");
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("saves a target scoped to the workspace and audits it", async () => {
    const { POST } = await import("../route");
    const res = await POST(post(VALID));
    expect(res.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { environmentId_repositoryFullName: { environmentId: "env_1", repositoryFullName: "acme/checkout" } },
      create: expect.objectContaining({ organizationId: "org-1", provider: "aws", ecsService: "checkout" }),
    }));
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "environment.service_target_set", organizationId: "org-1" }));
  });

  it("removes only this workspace's target and audits it", async () => {
    const { DELETE } = await import("../route");
    const res = await DELETE(new NextRequest(`${URL_BASE}?environmentId=env_1&repositoryFullName=acme/checkout`, { method: "DELETE" }));
    expect(res.status).toBe(200);
    expect(mocks.deleteMany).toHaveBeenCalledWith({ where: { organizationId: "org-1", environmentId: "env_1", repositoryFullName: "acme/checkout" } });
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "environment.service_target_removed" }));
  });
});
