import { describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ run: vi.fn(async (req: Request) => new Response(JSON.stringify({ ok: true, body: await req.json() }))) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { hostingApp: { findFirst: async () => ({ repositoryFullName: "acme/web" }) }, hostingTarget: { findFirst: async () => ({ id: "t1" }) } } }));
vi.mock("@/lib/releaseops/governedDeploy", () => ({ runGovernedDeploy: (req: Request) => m.run(req) }));
vi.mock("@/lib/hosting/cockpitDeployAuthority", () => ({ resolveCockpitDeployActor: async () => ({ ok: true, actor: {} }), createCockpitGithubWriteGuard: () => null }));
import { governedAppDeploy } from "../appDeploy";

describe("Hosting deploys and the production guard (round 3)", () => {
  it("passes the fix-forward reason to the governed deploy, where the guard decides", async () => {
    const base = { organizationId: "org", userId: "u1", appId: "app_1", idempotencyKey: "k" };
    const res = await governedAppDeploy({ ...base, input: { environmentId: "env_prod", ref: "main", guardFixReason: "Fixes the checkout 500s from release 41" } });
    expect((await res.json()).body).toMatchObject({ repositoryFullName: "acme/web", environmentId: "env_prod", guardFixReason: "Fixes the checkout 500s from release 41" });
    const plain = await governedAppDeploy({ ...base, input: { environmentId: "env_prod", ref: "main" } });
    expect((await plain.json()).body).not.toHaveProperty("guardFixReason");
  });
});
