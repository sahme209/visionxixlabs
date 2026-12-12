import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  policies: vi.fn(async (): Promise<unknown[]> => [{
    branchPattern: "main", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], requireCodeowners: false,
    environment: { name: "Production", tags: ["merge:conversations-resolved", "merge:approvals:2", "merge:deployed:staging", "merge:deployed:preview", "merge:path-block:infra/prod/", "merge:max-file-kb:512"] },
  }]),
  envs: vi.fn(async (): Promise<unknown[]> => [{ slug: "staging", name: "Staging" }]),
}));
vi.mock("@/lib/db", () => ({ prisma: { branchEnvironmentPolicy: { findMany: m.policies }, environment: { findMany: m.envs } } }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ appUrl: "https://example.test" }) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn() }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(), recordForgejoCheck: vi.fn() }));
vi.mock("../forgejoMergeApprovals", () => ({ v19ApprovedEnvironmentsFor: vi.fn() }));
vi.mock("../conversationEvidenceServer", () => ({ loadConversationEvidence: vi.fn() }));
vi.mock("../deployEvidenceServer", () => ({ loadDeploymentEvidence: vi.fn() }));

import { loadMergeRules } from "../forgejoMergeCheckRun";

describe("loadMergeRules", () => {
  it("gives V19 Code repositories the deploy-first rule with environment names", async () => {
    const [rule] = await loadMergeRules("o", "repo1", "v19_code");
    expect(rule.requiredDeployments).toEqual(["staging", "preview"]);
    expect(rule.deployTargetNames).toEqual({ staging: "Staging" });
    expect(rule.requiredApprovals).toBe(2);
    expect(rule.fileRules).toEqual({ paths: ["infra/prod/"], extensions: [], maxFileKb: 512 });
  });

  it("never gives GitHub repositories the V19 Code-only rules", async () => {
    m.envs.mockClear();
    const [rule] = await loadMergeRules("o", "repo1", "github");
    expect(rule.requiredDeployments).toBeUndefined();
    expect(rule.requireResolvedConversations).toBeUndefined();
    expect(rule.fileRules).toBeUndefined();
    expect(m.envs).not.toHaveBeenCalled();
  });
});
