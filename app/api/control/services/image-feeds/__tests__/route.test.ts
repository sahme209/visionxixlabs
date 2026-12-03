import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: { isAuthenticated: true, organizationId: "org1", userId: "u1", email: "a@example.test", roles: ["owner"] as string[] },
  count: vi.fn(), create: vi.fn(), del: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: { imageFeed: { count: m.count, create: m.create, deleteMany: m.del } } }));

const post = (fields: Record<string, string>) => new NextRequest("https://visionxixlabs.com/api/control/services/image-feeds", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
const where = (res: Response) => new URL(res.headers.get("location")!);
const ecr = { action: "create", name: "api-images", kind: "ecr", repository: "api", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19-feed", registry: "", tenantId: "" };

beforeEach(() => {
  m.ctx.roles = ["owner"];
  m.count.mockResolvedValue(0);
  m.create.mockResolvedValue({ id: "f1" });
  m.del.mockResolvedValue({ count: 1 });
});
afterEach(() => vi.resetAllMocks());

describe("POST /api/control/services/image-feeds", () => {
  it("saves a feed with its closed settings and full image name, and audits it", async () => {
    const { POST } = await import("../route");
    const res = await POST(post(ecr));
    expect(res.status).toBe(303);
    expect(where(res).searchParams.get("feedResult")).toBe("created");
    expect(where(res).hash).toBe("#image-feeds");
    expect(m.create).toHaveBeenCalledWith({ data: { organizationId: "org1", name: "api-images", kind: "ecr", config: { region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19-feed", repository: "api" }, image: "123456789012.dkr.ecr.us-east-1.amazonaws.com/api", createdBy: "u1" }, select: { id: true } });
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ entityRef: "image_feed:api-images" }));
  });

  it("explains invalid settings and never saves them", async () => {
    const { POST } = await import("../route");
    const res = await POST(post({ ...ecr, kind: "oci_public", registry: "intranet.local" }));
    expect(where(res).searchParams.get("feedResult")).toBe("invalid");
    expect(where(res).searchParams.get("feedDetail")).toContain("not used by this kind");
    expect((await POST(post({ ...ecr, name: "Bad Name" }))).headers.get("location")).toContain("feedResult=invalid");
    expect((await POST(post({ ...ecr, kind: "s3" }))).headers.get("location")).toContain("feedResult=invalid");
    expect(m.create).not.toHaveBeenCalled();
  });

  it("refuses non-admins, enforces the limit and deletes only the workspace's own feed", async () => {
    const { POST } = await import("../route");
    m.ctx.roles = ["operator"];
    expect((await POST(post(ecr))).status).toBe(403);
    m.ctx.roles = ["admin"];
    m.count.mockResolvedValueOnce(30);
    expect(where(await POST(post(ecr))).searchParams.get("feedResult")).toBe("limit");
    expect(where(await POST(post({ action: "delete", id: "f1" }))).searchParams.get("feedResult")).toBe("deleted");
    expect(m.del).toHaveBeenCalledWith({ where: { id: "f1", organizationId: "org1" } });
  });
});
