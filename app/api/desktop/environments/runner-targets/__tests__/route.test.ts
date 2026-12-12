import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  session: vi.fn(), env: vi.fn(), targets: vi.fn(), servers: vi.fn(), server: vi.fn(),
  service: vi.fn(), workflow: vi.fn(), hosting: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findUnique: m.env },
  runnerDeployTarget: { findMany: m.targets, upsert: m.upsert, deleteMany: m.deleteMany },
  hostingServer: { findMany: m.servers, findFirst: m.server },
  serviceDeploymentTarget: { findUnique: m.service },
  workflowDeploymentTarget: { findUnique: m.workflow },
  hostingTarget: { findUnique: m.hosting },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/desktop/configurationMutationRefusal", () => ({
  withUnenrolledConfigurationMutation: async (prisma: unknown, _a: unknown, _s: unknown, check: () => Promise<void>, mutate: (tx: unknown) => unknown) => { await check(); return mutate(prisma); },
}));

import { DELETE, GET, POST } from "../route";

const base = "https://visionxixlabs.com/api/desktop/environments/runner-targets";
const post = (body: unknown) => POST(new NextRequest(base, { method: "POST", body: JSON.stringify(body) }));
const session = { id: "sess-1", userId: "user-1", organizationId: "org-1", credentialKind: "desktop_session" };

beforeEach(() => {
  vi.resetAllMocks();
  m.session.mockResolvedValue(session);
  m.env.mockResolvedValue({ id: "env_1", organizationId: "org-1", name: "Production" });
  m.servers.mockResolvedValue([{ id: "srv_1", name: "box-1", status: "active" }, { id: "srv_2", name: "box-2", status: "active" }, { id: "srv_3", name: "box-3", status: "active" }]);
  m.service.mockResolvedValue(null); m.workflow.mockResolvedValue(null); m.hosting.mockResolvedValue(null);
  m.upsert.mockImplementation(async ({ create }) => ({ id: "t1", ...create }));
  m.audit.mockResolvedValue(undefined);
});

describe("GET runner targets", () => {
  it("lists targets and says which servers take deploys", async () => {
    m.targets.mockResolvedValue([{ id: "t1", repositoryFullName: "acme/web", serverId: "srv_1" }]);
    m.servers.mockResolvedValue([{ id: "srv_1", name: "box-1", status: "active", ciEnabled: false }]);
    const body = await (await GET(new NextRequest(`${base}?environmentId=env_1`))).json();
    expect(body.data).toMatchObject({ processPath: ".v19/deploy.json", servers: [{ id: "srv_1", ready: false }] });
    expect(m.targets.mock.calls[0]![0].where).toEqual({ organizationId: "org-1", environmentId: "env_1" });
  });
  it("refuses another workspace's environment and says when storage is down", async () => {
    m.env.mockResolvedValueOnce({ id: "env_1", organizationId: "other", name: "x" });
    expect((await GET(new NextRequest(`${base}?environmentId=env_1`))).status).toBe(404);
    m.targets.mockRejectedValue(new Error("db"));
    m.servers.mockResolvedValue([]);
    expect((await GET(new NextRequest(`${base}?environmentId=env_1`))).status).toBe(503);
  });
});

describe("POST runner target", () => {
  it("needs an admin and saves the target, audited", async () => {
    const res = await post({ environmentId: "env_1", repositoryFullName: "Acme/Web", serverId: "srv_1" });
    expect(res.status).toBe(200);
    expect(m.session.mock.calls[0]![1]).toMatchObject({ requiredCapability: "policy:manage", allowApiKey: false });
    expect(m.upsert.mock.calls[0]![0].create).toMatchObject({ organizationId: "org-1", repositoryFullName: "acme/web", serverId: "srv_1" });
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "environment.runner_target_set" });
  });
  it("refuses a target another kind of target would shadow", async () => {
    m.hosting.mockResolvedValue({ id: "h1" });
    const res = await post({ environmentId: "env_1", repositoryFullName: "acme/web", serverId: "srv_1" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "other_target_wins" });
    expect(m.upsert).not.toHaveBeenCalled();
  });
  it("refuses bad input and a server from another workspace", async () => {
    expect((await post({ environmentId: "env_1", repositoryFullName: "nope", serverId: "srv_1" })).status).toBe(422);
    expect((await post({ environmentId: "env_1", repositoryFullName: "acme/web", serverId: "bad id" })).status).toBe(422);
    expect((await post({ environmentId: "env_1", repositoryFullName: "acme/web", serverId: "srv_9" })).status).toBe(404);
    expect(m.servers.mock.calls.at(-1)![0].where).toEqual({ id: { in: ["srv_9"] }, organizationId: "org-1" });
    expect((await post({ environmentId: "env_1", repositoryFullName: "acme/web", serverIds: ["srv_1", "srv_1"] })).status).toBe(422);
    expect((await post({ environmentId: "env_1", repositoryFullName: "acme/web", serverIds: [] })).status).toBe(422);
    expect((await post({ environmentId: "env_1", repositoryFullName: "acme/web", serverIds: ["srv_1", "srv_2"], rolloutWindow: "5%" })).status).toBe(422);
    m.session.mockResolvedValue(null);
    expect((await post({ environmentId: "env_1", repositoryFullName: "acme/web", serverId: "srv_1" })).status).toBe(401);
  });
});

describe("POST a rollout across several servers", () => {
  it("keeps the servers in order with the rolling window, and says it in the audit line", async () => {
    const res = await post({ environmentId: "env_1", repositoryFullName: "acme/web", serverIds: ["srv_3", "srv_1", "srv_2"], rolloutWindow: "1" });
    expect(res.status).toBe(200);
    expect(m.upsert.mock.calls[0]![0].create).toMatchObject({ serverId: "srv_3", serverIds: ["srv_3", "srv_1", "srv_2"], rolloutWindow: "1" });
    expect(m.audit.mock.calls[0]![1].summary).toContain("3 V19 Runner servers (box-3, box-1, box-2): one server at a time, in 3 batches");
  });
  it("stores no window for one server", async () => {
    await post({ environmentId: "env_1", repositoryFullName: "acme/web", serverIds: ["srv_1"], rolloutWindow: "50%" });
    expect(m.upsert.mock.calls[0]![0].create).toMatchObject({ serverIds: ["srv_1"], rolloutWindow: null });
  });
});

describe("DELETE runner target", () => {
  it("removes it and audits, or says not found", async () => {
    m.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const del = () => DELETE(new NextRequest(`${base}?environmentId=env_1&repositoryFullName=acme/web`, { method: "DELETE" }));
    expect((await del()).status).toBe(200);
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "environment.runner_target_removed" });
    expect((await del()).status).toBe(404);
  });
});
