import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  resolveRequestDesktopSession: vi.fn(),
  findEnvironment: vi.fn(),
  targets: vi.fn(async (_args?: unknown) => [] as unknown[]),
  servers: vi.fn(async (_args?: unknown) => [] as unknown[]),
  rollouts: vi.fn(async (_args?: unknown) => [] as unknown[]),
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.resolveRequestDesktopSession }));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: mocks.findEnvironment },
  hostingTarget: { findMany: mocks.targets },
  hostingServer: { findMany: mocks.servers },
  hostingRollout: { findMany: mocks.rollouts },
} }));

import { GET } from "../route";

const get = (environmentId: string) => GET(new NextRequest(`https://visionxixlabs.com/api/desktop/environments/hosting-targets?environmentId=${environmentId}`));

describe("GET /api/desktop/environments/hosting-targets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveRequestDesktopSession.mockResolvedValue({ id: "sess-1", userId: "user-1", organizationId: "org-1" });
    mocks.findEnvironment.mockResolvedValue({ id: "env_1" });
  });

  it("needs a desktop session", async () => {
    mocks.resolveRequestDesktopSession.mockResolvedValue(null);
    expect((await get("env_1")).status).toBe(401);
  });

  it("refuses another workspace's or a malformed environment", async () => {
    expect((await get("bad id")).status).toBe(404);
    mocks.findEnvironment.mockResolvedValue(null);
    expect((await get("env_2")).status).toBe(404);
    expect(mocks.findEnvironment).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "env_2", organizationId: "org-1" } }));
  });

  it("returns each target with its server's health and its latest rollouts, scoped to the workspace", async () => {
    mocks.targets.mockResolvedValue([{ id: "t1", serverId: "s1", repositoryFullName: "acme/api", slot: "acme-api-staging", port: 3000, healthPath: "/health", domains: ["staging.api.example.com"] }]);
    mocks.servers.mockResolvedValue([{ id: "s1", name: "oracle", status: "active", lastSeenAt: new Date() }]);
    mocks.rollouts.mockResolvedValue([{ id: "r1", targetId: "t1", image: "img", commitSha: "abc", status: "healthy", reason: null, createdAt: new Date(), finishedAt: new Date() }]);
    const res = await get("env_1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.targets[0]).toMatchObject({ repositoryFullName: "acme/api", server: { name: "oracle", health: "online" }, rollouts: [{ id: "r1", status: "healthy" }] });
    expect(body.data.targets[0].rollouts[0].targetId).toBeUndefined();
    for (const m of [mocks.targets, mocks.servers, mocks.rollouts]) expect(m.mock.calls[0][0]).toMatchObject({ where: expect.objectContaining({ organizationId: "org-1" }) });
  });

  it("reports the store being unavailable instead of an empty list", async () => {
    mocks.targets.mockRejectedValue(new Error("db down"));
    expect((await get("env_1")).status).toBe(503);
  });
});
