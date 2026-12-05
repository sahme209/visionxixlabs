// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ lastDeploy: vi.fn(), identities: vi.fn(), users: vi.fn(), writers: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { deploymentExecution: { findFirst: m.lastDeploy }, agentIdentity: { findMany: m.identities }, user: { findMany: m.users } } }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ listChangeWriters: m.writers }));
import { approverWroteChange, checkSeparation, independenceNeeded } from "../independentApprovalGate";

const human = { pullRequestAuthor: "robin", headBranch: "feature/x", pullRequestBody: "", commits: [{ authorEmail: "robin@acme.test", authorLogin: "robin", committerEmail: "robin@acme.test", committerLogin: "robin", message: "Fix" }] };
const agentFacts = { ...human, headBranch: "codex/fix" };
const writers = [{ name: "Robin", email: "robin@acme.test", login: "robin", roles: ["author" as const] }];
const read = (facts: typeof human, complete = true) => ({ ok: true, data: { complete, commitCount: 1, pullRequestNumber: 4, writers, facts } });
const base = { organizationId: "org", environmentId: "env", owner: "acme", repo: "app", commitSha: "c".repeat(40), installationToken: "t" };
const agentRule = { independentApprover: false, agentChanges: true };

beforeEach(() => {
  vi.clearAllMocks();
  m.lastDeploy.mockResolvedValue(null);
  m.identities.mockResolvedValue([]);
  m.users.mockResolvedValue([{ id: "robin-id", email: "robin@acme.test", name: "Robin" }, { id: "sam-id", email: "sam@acme.test", name: "Sam" }]);
});

describe("independenceNeeded", () => {
  const change = (agents: number, complete = true) => ({ complete, writers: [], agents: Array.from({ length: agents }, () => ({ vendor: "X", signals: [] })) });
  it("always needs it under the plain independent-approver rule", () => {
    expect(independenceNeeded({ independentApprover: true, agentChanges: false }, null)).toBe(true);
  });
  it("needs it under the agent rule only when an agent worked on the change, and fails closed when it can't tell", () => {
    expect(independenceNeeded(agentRule, change(1))).toBe(true);
    expect(independenceNeeded(agentRule, change(0))).toBe(false);
    expect(independenceNeeded(agentRule, change(0, false))).toBeNull();
    expect(independenceNeeded(agentRule, null)).toBeNull();
    expect(independenceNeeded({ independentApprover: false, agentChanges: false }, null)).toBe(false);
  });
});

describe("checkSeparation under the AI agent rule", () => {
  it("lets a purely human change through without an independent approver", async () => {
    m.writers.mockResolvedValue(read(human));
    expect(await checkSeparation({ ...base, rules: agentRule, approverUserIds: ["robin-id"], requiredApprovals: 1 })).toEqual({ ok: true, notRequired: true, agents: [] });
  });

  it("refuses when the only approver wrote an agent-assisted change, naming the agent", async () => {
    m.writers.mockResolvedValue(read(agentFacts));
    const r = await checkSeparation({ ...base, rules: agentRule, approverUserIds: ["robin-id"], requiredApprovals: 1 });
    expect(r).toMatchObject({ ok: false, error: "approver_wrote_change", agents: [{ vendor: "OpenAI Codex" }] });
    expect((r as { message: string }).message).toMatch(/OpenAI Codex \(branch codex\/fix\)/);
  });

  it("passes an agent-assisted change approved by someone who didn't work on it", async () => {
    m.writers.mockResolvedValue(read(agentFacts));
    expect(await checkSeparation({ ...base, rules: agentRule, approverUserIds: ["sam-id"], requiredApprovals: 1 })).toMatchObject({ ok: true, agents: [{ vendor: "OpenAI Codex" }] });
  });

  it("uses the workspace's own agent identities", async () => {
    m.identities.mockResolvedValue([{ kind: "login", value: "robin", vendor: "Acme agent" }]);
    m.writers.mockResolvedValue(read(human));
    expect(await checkSeparation({ ...base, rules: agentRule, approverUserIds: ["robin-id"], requiredApprovals: 1 })).toMatchObject({ ok: false, error: "approver_wrote_change", agents: [{ vendor: "Acme agent" }] });
  });

  it("refuses an agent change on an environment that requires no approval", async () => {
    m.writers.mockResolvedValue(read(agentFacts));
    const r = await checkSeparation({ ...base, rules: agentRule, approverUserIds: [], requiredApprovals: 0 });
    expect(r).toMatchObject({ ok: false, error: "independent_approval_rule_missing" });
    expect((r as { message: string }).message).toMatch(/AI coding agent worked on this change/);
  });

  it("fails closed when GitHub can't list the whole change", async () => {
    m.writers.mockResolvedValue(read(human, false));
    expect(await checkSeparation({ ...base, rules: agentRule, approverUserIds: ["sam-id"], requiredApprovals: 1 })).toMatchObject({ ok: false, error: "change_writers_unverifiable" });
    m.writers.mockResolvedValue({ ok: false, error: "github_500" });
    expect(await checkSeparation({ ...base, rules: agentRule, approverUserIds: ["sam-id"], requiredApprovals: 1 })).toMatchObject({ ok: false, error: "change_writers_unverifiable" });
  });
});

describe("approverWroteChange", () => {
  it("stops a writer approving an agent-assisted change and lets an outsider approve", async () => {
    m.writers.mockResolvedValue(read(agentFacts));
    expect(await approverWroteChange({ ...base, userId: "robin-id", rules: agentRule })).toMatchObject({ error: "approver_wrote_change", message: expect.stringMatching(/OpenAI Codex/) });
    expect(await approverWroteChange({ ...base, userId: "sam-id", rules: agentRule })).toBeNull();
  });
  it("doesn't get in the way of a human change under the agent rule", async () => {
    m.writers.mockResolvedValue(read(human));
    expect(await approverWroteChange({ ...base, userId: "robin-id", rules: agentRule })).toBeNull();
  });
});
