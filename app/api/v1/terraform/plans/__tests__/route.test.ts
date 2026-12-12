import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";

const m = vi.hoisted(() => ({ auth: vi.fn(), save: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/changes/apiAuth", () => ({
  changeApiAuth: m.auth, noStore: { "Cache-Control": "no-store" },
  readJson: async (req: Request) => ({ value: await req.json() }),
}));
vi.mock("@/lib/tfPlan/tfPlanStore", () => ({ saveTfPlan: m.save }));

import { POST } from "../route";

const plan = { format_version: "1.2", resource_changes: [{ address: "aws_db_instance.main", mode: "managed", type: "aws_db_instance", change: { actions: ["update"], before: { password: "old", deletion_protection: true }, after: { password: "hunter2", deletion_protection: false }, after_sensitive: { password: true } } }] };
const body = { repository: "acme/infra", commit: "b".repeat(40), root: "envs/prod", environment: "prod", plan };
const req = (b: unknown) => new Request("https://x/api/v1/terraform/plans", { method: "POST", body: JSON.stringify(b) }) as never;

describe("POST /api/v1/terraform/plans", () => {
  beforeEach(() => { m.auth.mockResolvedValue({ organizationId: "org1", apiKeyId: "key1" }); m.save.mockResolvedValue({ id: "p1", replaced: false }); });

  it("keeps facts, never a value, and answers what it found", async () => {
    const res = await POST(req(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, id: "p1", counts: { update: 1 }, findings: ["destroy-guard-off"], replaced: false });
    const [caller, facts, digest] = m.save.mock.calls[0];
    expect(caller).toEqual({ organizationId: "org1", apiKeyId: "key1" });
    expect(JSON.stringify(facts)).not.toContain("hunter2");
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a bad upload with its reason and saves nothing", async () => {
    const res = await POST(req({ ...body, plan: { format_version: "1.0", values: {} } }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "not_a_plan" });
    expect(m.save).not.toHaveBeenCalled();
  });

  it("answers 503 when V19 could not keep it", async () => {
    m.save.mockRejectedValueOnce(new Error("db"));
    expect((await POST(req(body))).status).toBe(503);
  });

  it("passes auth refusals through", async () => {
    m.auth.mockResolvedValueOnce(NextResponse.json({ ok: false }, { status: 401 }));
    expect((await POST(req(body))).status).toBe(401);
  });
});
