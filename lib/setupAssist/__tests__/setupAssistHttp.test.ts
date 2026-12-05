import { beforeEach, describe, expect, it, vi } from "vitest";

const auditCreate = vi.fn(async (_: unknown) => ({}));
const extract = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { auditEvent: { create: (a: unknown) => auditCreate(a) } } }));
vi.mock("@/lib/axiom/agentRuntime/governedAiCall", () => ({ resolveGovernedAiCall: vi.fn(async () => ({ ok: true, extract })) }));
vi.mock("@/lib/ai/workspaceProviderPolicy", () => ({ loadWorkspaceAIProviderPolicyWithState: vi.fn(async () => ({ policy: { enabled: true }, storageState: "ready" })) }));
vi.mock("@/lib/ai/workspaceByok", () => ({ readWorkspaceByokCredentials: vi.fn(async () => null) }));
vi.mock("@/lib/billing/checkWorkspaceAICredits", () => ({ checkWorkspaceAICredits: vi.fn(async () => ({ kind: "allow" })) }));
vi.mock("@/lib/billing/starterActionStore", () => ({ readStarterBalance: vi.fn() }));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: () => true }));

import { readSetupAssist, writeSetupAssist } from "../setupAssistHttp";

const caller = { organizationId: "org_1", userId: "u_1", surface: "cockpit" as const };
beforeEach(() => { auditCreate.mockClear(); extract.mockReset(); });

describe("setup assist http", () => {
  it("prices one use before anything runs", async () => {
    const r = await readSetupAssist(caller, "hosting_add_server");
    expect(r.body).toMatchObject({ ok: true, data: { available: true, price: { kind: "credits" } } });
    expect((await readSetupAssist(caller, "nope")).status).toBe(400);
  });

  it("proposes validated values and records field names only in the audit trail", async () => {
    extract.mockResolvedValue({ data: { values: { name: "oracle-ashburn-1" }, summary: "Named for the provider and region.", steps: ["Run the install command in Oracle Cloud Shell."] } });
    const r = await writeSetupAssist(caller, { action: "propose", task: "hosting_add_server", request: "Add my Oracle free VM in Ashburn" });
    expect(r.body).toMatchObject({ ok: true, data: { proposal: { values: { name: "oracle-ashburn-1" } } } });
    const audit = (auditCreate.mock.calls[0][0] as { data: Record<string, unknown> }).data;
    expect(audit).toMatchObject({ organizationId: "org_1", actorUserId: "u_1", kind: "setup_assist.proposed", subjectKind: "setup_assist", detailJson: { task: "hosting_add_server", fields: ["name"] } });
    expect(JSON.stringify(audit)).not.toContain("Ashburn");
  });

  it("refuses empty or oversized requests and unknown proposal ids without calling the model", async () => {
    expect((await writeSetupAssist(caller, { action: "propose", task: "hosting_add_server", request: " " })).body.error).toBe("setup_request_required");
    expect((await writeSetupAssist(caller, { action: "propose", task: "hosting_add_server", request: "x".repeat(1001) })).body.error).toBe("setup_request_too_long");
    expect((await writeSetupAssist(caller, { action: "used", task: "hosting_add_server", proposalId: "evil" })).status).toBe(400);
    expect(extract).not.toHaveBeenCalled();
    const used = await writeSetupAssist(caller, { action: "used", task: "hosting_add_server", proposalId: "sa_12345678-1234-1234-1234-123456789abc" });
    expect(used.body).toEqual({ ok: true, data: { recorded: true } });
  });
});
