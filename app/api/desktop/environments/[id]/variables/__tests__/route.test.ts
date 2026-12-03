import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  resolve: vi.fn(), env: vi.fn(), vars: vi.fn(), sets: vi.fn(), last: vi.fn(), count: vi.fn(), create: vi.fn(), find: vi.fn(), update: vi.fn(), del: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: m.env },
  configVariable: { findMany: m.vars, count: m.count, create: m.create, findFirst: m.find, updateMany: m.update, deleteMany: m.del },
  variableSet: { findMany: m.sets },
  deploymentExecution: { findFirst: m.last },
} }));

const url = "https://app.test/api/desktop/environments/env-prod/variables";
const params = { params: Promise.resolve({ id: "env-prod" }) };
const json = (method: string, body: unknown) => new NextRequest(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("desktop environment variables", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.resolve.mockResolvedValue({ userId: "priya", organizationId: "org-1", role: "owner", capabilities: [] });
    m.env.mockResolvedValue({ id: "env-prod", tags: [] });
    m.vars.mockResolvedValue([
      { key: "API_URL", value: "https://api.example.test", scopeKey: "workspace", version: 1 },
      { key: "API_URL", value: "https://prod.example.test", scopeKey: "env:env-prod", version: 3 },
      { key: "DB_PASSWORD", value: "secret://aws-sm/prod/db#password", scopeKey: "env:env-prod", version: 1 },
    ]);
    m.sets.mockResolvedValue([]);
    m.last.mockResolvedValue({ configDigest: "old", createdAt: new Date("2026-12-01T00:00:00Z") });
    m.audit.mockResolvedValue(undefined);
  });

  it("returns what the environment resolves to, with secret references and the CI command to resolve them", async () => {
    const { GET } = await import("../route");
    const res = await GET(new NextRequest(url), params);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.variables.find((v: { key: string }) => v.key === "API_URL")).toMatchObject({ value: "https://prod.example.test", source: "environment" });
    const ref = body.data.variables.find((v: { key: string }) => v.key === "DB_PASSWORD").secretReference;
    expect(ref).toMatchObject({ provider: "aws-sm", path: "prod/db", field: "password" });
    expect(ref.resolveCommand).toContain("prod/db");
    expect(body.data.lastDeployment).toMatchObject({ changedSince: true });
    expect(body.data.own).toEqual([{ key: "API_URL", version: 3 }, { key: "DB_PASSWORD", version: 1 }]);
    expect(body.data.canEdit).toBe(true);
  });

  it("refuses a credential-like value and lets only owners and admins write", async () => {
    const { PUT } = await import("../route");
    const res = await PUT(json("PUT", { key: "TOKEN", value: "ghp_" + "a".repeat(36) }), params);
    expect(res.status).toBe(422);
    expect(m.create).not.toHaveBeenCalled();
    m.resolve.mockResolvedValue(undefined);
    expect((await PUT(json("PUT", { key: "REGION", value: "eu-west-1" }), params)).status).toBe(403);
  });

  it("sets and removes this environment's own value, audited, with version checks", async () => {
    m.count.mockResolvedValue(3);
    m.create.mockResolvedValue({ key: "REGION", version: 1 });
    const { PUT, DELETE } = await import("../route");
    expect((await PUT(json("PUT", { key: "REGION", value: "eu-west-1" }), params)).status).toBe(201);
    expect(m.create.mock.calls[0][0].data).toMatchObject({ organizationId: "org-1", scopeKey: "env:env-prod", environmentId: "env-prod", key: "REGION" });
    m.update.mockResolvedValue({ count: 0 });
    expect((await PUT(json("PUT", { key: "REGION", value: "us-east-1", expectedVersion: 1 }), params)).status).toBe(409);
    m.del.mockResolvedValue({ count: 1 });
    expect((await DELETE(json("DELETE", { key: "REGION", expectedVersion: 1 }), params)).status).toBe(200);
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ entityRef: "config_variable:env:env-prod:REGION" }));
  });
});
