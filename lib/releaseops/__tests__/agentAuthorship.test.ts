import { describe, expect, it } from "vitest";
import { BUILT_IN_AGENT_IDENTITIES, describeAgents, detectAgents, normalizeAgentIdentity, type ChangeFacts } from "../agentAuthorship";

const commit = (over: Partial<ChangeFacts["commits"][number]> = {}) => ({ authorEmail: "dev@acme.test", authorLogin: "dev", committerEmail: "dev@acme.test", committerLogin: "dev", message: "Fix login", ...over });
const facts = (over: Partial<ChangeFacts> = {}): ChangeFacts => ({ pullRequestAuthor: "dev", headBranch: "feature/login", pullRequestBody: "", commits: [commit()], ...over });

describe("detectAgents", () => {
  it("finds nothing on a plain human change", () => {
    expect(detectAgents(facts())).toEqual([]);
  });

  it("recognises each vendor by the mark it leaves, and says where", () => {
    expect(detectAgents(facts({ pullRequestAuthor: "Copilot", headBranch: "copilot/fix-login" }))).toEqual([
      { vendor: "GitHub Copilot coding agent", signals: [{ kind: "login", value: "Copilot", where: "opened the pull request" }, { kind: "branch_prefix", value: "copilot/", where: "branch copilot/fix-login" }] },
    ]);
    expect(detectAgents(facts({ headBranch: "codex/fix-login" }))[0]?.vendor).toBe("OpenAI Codex");
    expect(detectAgents(facts({ pullRequestAuthor: "devin-ai-integration[bot]" }))[0]?.vendor).toBe("Devin");
    expect(detectAgents(facts({ commits: [commit({ authorLogin: "google-labs-jules[bot]" })] }))[0]?.signals[0]?.where).toBe("commit author");
    expect(detectAgents(facts({ commits: [commit({ message: "Fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>" })] }))[0]).toMatchObject({ vendor: "Claude Code", signals: [{ kind: "trailer", where: "commit message" }] });
    expect(detectAgents(facts({ commits: [commit({ committerEmail: "198982749+Copilot@users.noreply.github.com" })] }))[0]).toMatchObject({ vendor: "GitHub Copilot", signals: [{ kind: "email", where: "committer" }] });
  });

  it("matches logins case-insensitively but emails whole unless the rule is a suffix", () => {
    expect(detectAgents(facts({ pullRequestAuthor: "CURSOR[BOT]" }))[0]?.vendor).toBe("Cursor agent");
    expect(detectAgents(facts({ commits: [commit({ authorEmail: "not-noreply@anthropic.com" })] }))).toEqual([]);
  });

  it("adds the workspace's own identities and reports several vendors in a stable order", () => {
    const extra = [{ kind: "login" as const, value: "acme-agent[bot]", vendor: "Acme agent" }];
    const found = detectAgents(facts({ pullRequestAuthor: "acme-agent[bot]", headBranch: "codex/x" }), extra);
    expect(found.map((a) => a.vendor)).toEqual(["Acme agent", "OpenAI Codex"]);
    expect(describeAgents(found)).toBe("Acme agent (opened the pull request), OpenAI Codex (branch codex/x)");
  });

  it("lists each signal once even when many commits carry it", () => {
    const found = detectAgents(facts({ commits: [commit({ authorLogin: "claude[bot]" }), commit({ authorLogin: "claude[bot]" })] }));
    expect(found[0]?.signals).toHaveLength(1);
  });
});

describe("normalizeAgentIdentity", () => {
  it("accepts a well-formed identity and trims it", () => {
    expect(normalizeAgentIdentity({ kind: "email", value: "  bot@acme.test ", vendor: " Acme " })).toEqual({ kind: "email", value: "bot@acme.test", vendor: "Acme" });
  });
  it("refuses identities that would match too much or can't be stored safely", () => {
    expect(normalizeAgentIdentity({ kind: "branch_prefix", value: "feature", vendor: "x" })).toBeNull();
    expect(normalizeAgentIdentity({ kind: "login", value: "ab", vendor: "x" })).toBeNull();
    expect(normalizeAgentIdentity({ kind: "login", value: "bot[bot]", vendor: "" })).toBeNull();
    expect(normalizeAgentIdentity({ kind: "trailer", value: "a\nb c", vendor: "x" })).toBeNull();
    expect(normalizeAgentIdentity({ kind: "regex", value: "bot[bot]", vendor: "x" })).toBeNull();
  });
  it("keeps every built-in identity valid", () => {
    for (const b of BUILT_IN_AGENT_IDENTITIES) expect(normalizeAgentIdentity(b)).not.toBeNull();
  });
});
