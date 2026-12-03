import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => ({ isAuthenticated: true, organizationId: "org-1", userId: "u1", roles: ["owner"] }) }));
vi.mock("@/lib/db", () => ({ prisma: {} }));

const post = (body: unknown) => new NextRequest("https://visionxixlabs.com/api/dashboard/drift-evaluate", { method: "POST", body: JSON.stringify(body) });

describe("POST /api/dashboard/drift-evaluate", () => {
  it("refuses entries in the wrong shape instead of answering ok with nothing compared", async () => {
    const { POST } = await import("../route");
    const res = await POST(post({ declared: [{ id: "web", image: "sha256:aa" }], observed: [{ resource: "web" }] }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ ok: false, error: "invalid_resources", rejectedDeclared: 1, rejectedObserved: 1 });
  });
});
