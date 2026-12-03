// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ ctx: vi.fn() }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
import { GET } from "../route";
const call = (q: string) => GET(new NextRequest(`http://localhost/api/control/templates/kubernetes-delete?${q}`));
beforeEach(() => m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org1", roles: ["member"] }));
describe("GET /api/control/templates/kubernetes-delete", () => {
  it("downloads the runbook workflow for members", async () => {
    const r = await call("namespace=shop&kind=deployment&name=old-checkout");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="v19-runbook-delete-deployment-old-checkout.yml"');
    expect(await r.text()).toContain("v19_runbook_run");
  });
  it("refuses non-members and unsafe input", async () => {
    expect((await call("namespace=shop&kind=secret&name=db")).status).toBe(400);
    m.ctx.mockResolvedValueOnce({ isAuthenticated: false });
    expect((await call("namespace=shop&kind=deployment&name=a")).status).toBe(403);
  });
});
