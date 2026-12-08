import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), facts: vi.fn(), details: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: mocks.resolve }));
vi.mock("@/lib/onboarding/firstDeployFacts.server", () => ({ readFirstDeployFacts: mocks.facts, readSetupDetails: mocks.details }));

const req = () => new NextRequest("https://app.test/api/desktop/setup");

describe("GET /api/desktop/setup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolve.mockResolvedValue({ id: "s1", organizationId: "org-1", userId: "u-1", role: "owner", credentialKind: "desktop_session" });
    mocks.facts.mockResolvedValue({ sourceConnections: 1, environments: 2, deployments: 0, approvers: 1 });
    mocks.details.mockResolvedValue({ source: { kind: "github", account: "acme", allRepositories: false }, environments: [{ name: "Staging", tier: "stage" }, { name: "Production", tier: "prod" }], lastDeploy: null, members: 1, approvers: 1, pendingApprovers: 1, candidates: [] });
  });

  it("requires a paired desktop session and never falls back to an API key", async () => {
    mocks.resolve.mockResolvedValue(undefined);
    const { GET } = await import("../route");
    expect((await GET(req())).status).toBe(401);
    expect(mocks.facts).not.toHaveBeenCalled();
    expect(mocks.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredScope: "pipeline:read", allowApiKey: false }));
  });

  it("returns the same steps and summaries as the cockpit guide for the paired workspace", async () => {
    const { GET } = await import("../route");
    const res = await GET(req());
    expect(res.status).toBe(200);
    // The person looking is the one deploying: they never count as their own approver.
    expect(mocks.facts).toHaveBeenCalledWith("org-1", "u-1");
    expect(mocks.details).toHaveBeenCalledWith("org-1", "u-1");
    const body = await res.json();
    expect(body.data.steps.map((s: { id: string; done: boolean }) => [s.id, s.done])).toEqual([["connect", true], ["environments", true], ["deploy", false], ["team", false]]);
    expect(body.data.steps[0].summary).toBe("GitHub connected as acme, selected repositories.");
    // A pending owner/admin invite is shown, but the step stays to do until it is accepted.
    expect(body.data.steps[3].summary).toMatch(/invitation is waiting to be accepted/);
    expect(body.data).toMatchObject({ done: 2, total: 4, approverCandidates: [], canLetApprove: true });
  });

  it("offers the members who joined as approvers, and lets only an owner act on them", async () => {
    mocks.resolve.mockResolvedValue({ id: "s1", organizationId: "org-1", userId: "u-2", role: "admin", credentialKind: "desktop_session" });
    mocks.details.mockResolvedValue({ source: null, environments: [], lastDeploy: null, members: 2, approvers: 1, candidates: [{ userId: "u-3", name: "Morgan Lee" }] });
    const { GET } = await import("../route");
    const body = await (await GET(req())).json();
    expect(body.data).toMatchObject({ approverCandidates: [{ userId: "u-3", name: "Morgan Lee" }], canLetApprove: false });
    expect(body.data.steps[3].summary).toMatch(/^Morgan Lee joined as an approver\./);
  });

  it("reports unavailable instead of guessing when the facts cannot be read", async () => {
    mocks.facts.mockResolvedValue(null);
    const { GET } = await import("../route");
    const res = await GET(req());
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("setup_unavailable");
  });
});
