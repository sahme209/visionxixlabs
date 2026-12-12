import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";

const m = vi.hoisted(() => ({ auth: vi.fn(), save: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/changes/apiAuth", () => ({
  changeApiAuth: m.auth, noStore: { "Cache-Control": "no-store" },
  readJson: async (req: Request) => ({ value: await req.json() }),
}));
vi.mock("@/lib/kubeReview/kubeRenderStore", () => ({ saveRender: m.save }));

import { POST } from "../route";

const body = { repository: "acme/shop", commit: "b".repeat(40), source: "deploy/chart", renderer: "helm", manifests: "apiVersion: v1\nkind: Secret\nmetadata: { name: s }\ndata: { k: dmFsdWU= }\n" };
const req = (b: unknown) => new Request("https://x/api/v1/kubernetes/rendered", { method: "POST", body: JSON.stringify(b) }) as never;

describe("POST /api/v1/kubernetes/rendered", () => {
  beforeEach(() => { m.auth.mockResolvedValue({ organizationId: "org1", apiKeyId: "key1" }); m.save.mockResolvedValue({ id: "r1", replaced: false }); });

  it("saves a sealed render and says how many Secret values it sealed", async () => {
    const res = await POST(req(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, id: "r1", objects: 1, sealedSecretValues: 1 });
    expect(m.save.mock.calls[0][1].manifests).not.toContain("dmFsdWU=");
  });

  it("refuses a bad upload with its reason and saves nothing", async () => {
    const res = await POST(req({ ...body, renderer: "jsonnet" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "invalid_renderer" });
    expect(m.save).not.toHaveBeenCalled();
  });

  it("answers 503 when V19 could not keep it", async () => {
    m.save.mockRejectedValueOnce(new Error("db"));
    const res = await POST(req(body));
    expect(res.status).toBe(503);
  });

  it("passes auth refusals through", async () => {
    m.auth.mockResolvedValueOnce(NextResponse.json({ ok: false }, { status: 401 }));
    expect((await POST(req(body))).status).toBe(401);
  });
});
