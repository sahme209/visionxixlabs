import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readBackgroundModel: vi.fn(), loadPolicy: vi.fn(), available: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("resend", () => ({ Resend: class {} }));
vi.mock("../decisionLoop", () => ({ runDecisionLoop: vi.fn() }));
vi.mock("../actionApprovalResponder", () => ({ executeApprovedAction: vi.fn() }));
vi.mock("../toolExecution", () => ({ executeReadOnlyTool: vi.fn(), isProdEnvironmentTarget: vi.fn() }));
vi.mock("../proposalReview", () => ({ prepareProposalArgsForReview: vi.fn() }));
vi.mock("../agentIdentityPolicy", () => ({ readBackgroundModel: mocks.readBackgroundModel, readWorkspaceAgentIdentity: vi.fn() }));
vi.mock("@/lib/ai/AIProviderManager", () => ({ getAIProviderManager: () => ({ status: () => [{ provider: "vercel_gateway", configured: true }], isServiceProviderAvailable: mocks.available }) }));
vi.mock("@/lib/ai/workspaceProviderPolicy", async (original) => ({ ...await original<typeof import("@/lib/ai/workspaceProviderPolicy")>(), loadWorkspaceAIProviderPolicyWithState: mocks.loadPolicy }));

import { backgroundLegModel } from "../goalRunnerServer";

const HAIKU = "anthropic/claude-haiku-4.5";
const policy = (approvedModelIds: string[]) => ({
  enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: approvedModelIds[0] }, fallbackOrder: ["vercel_gateway"],
  gatewaySelection: { version: 1, defaultModelId: approvedModelIds[0], approvedModelIds },
});

describe("backgroundLegModel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.AXIOM_OFFLINE_MODE;
    mocks.available.mockReturnValue(true);
    mocks.readBackgroundModel.mockResolvedValue(HAIKU);
    mocks.loadPolicy.mockResolvedValue({ storageState: "ready", policy: policy(["anthropic/claude-sonnet-4.5", HAIKU]) });
  });

  it("returns the admin's model while it is approved", async () => {
    expect(await backgroundLegModel("org_1")).toBe(HAIKU);
  });
  it("has no preference when nothing is saved, without reading the model policy", async () => {
    mocks.readBackgroundModel.mockResolvedValue(null);
    expect(await backgroundLegModel("org_1")).toBeUndefined();
    expect(mocks.loadPolicy).not.toHaveBeenCalled();
  });
  it("falls back when the model left the approved list", async () => {
    mocks.loadPolicy.mockResolvedValue({ storageState: "ready", policy: policy(["anthropic/claude-sonnet-4.5"]) });
    expect(await backgroundLegModel("org_1")).toBeUndefined();
  });
  it("falls back when the policy cannot be read or the gateway is not available", async () => {
    mocks.loadPolicy.mockResolvedValueOnce({ storageState: "unavailable", policy: null });
    expect(await backgroundLegModel("org_1")).toBeUndefined();
    mocks.loadPolicy.mockRejectedValueOnce(new Error("db"));
    expect(await backgroundLegModel("org_1")).toBeUndefined();
    mocks.available.mockReturnValue(false);
    expect(await backgroundLegModel("org_1")).toBeUndefined();
  });
  it("has no preference on an offline installation", async () => {
    process.env.AXIOM_OFFLINE_MODE = "true";
    expect(await backgroundLegModel("org_1")).toBeUndefined();
    delete process.env.AXIOM_OFFLINE_MODE;
  });
});
