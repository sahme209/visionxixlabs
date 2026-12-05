/**
 * Which AI coding agents worked on a change, from the marks they leave on GitHub and V19 Code.
 *
 * Built-in identities come from how each agent publishes its work (pull request author bot accounts,
 * the branch prefixes agents open pull requests from, and commit trailers/addresses). A workspace adds
 * its own (an internal agent's bot login, a vendor V19 doesn't know yet) as AgentIdentity rows.
 *
 * Detection is evidence, not proof: a person can name a branch codex/… or leave a trailer in. Every
 * match reports the signal it came from, so a reviewer can see why. A false match only means a person
 * must approve the change; a missed agent is covered by the plain independent-approver rule.
 *
 * Pure: callers pass the change's facts and the workspace's extra identities.
 */

export type AgentSignalKind = "login" | "branch_prefix" | "email" | "trailer";
export interface AgentIdentityRule { kind: AgentSignalKind; value: string; vendor: string; builtIn?: boolean }

export const BUILT_IN_AGENT_IDENTITIES: readonly AgentIdentityRule[] = [
  { kind: "login", value: "copilot-swe-agent[bot]", vendor: "GitHub Copilot coding agent" },
  { kind: "login", value: "Copilot", vendor: "GitHub Copilot coding agent" },
  { kind: "branch_prefix", value: "copilot/", vendor: "GitHub Copilot coding agent" },
  { kind: "email", value: "+copilot@users.noreply.github.com", vendor: "GitHub Copilot" },
  { kind: "trailer", value: "co-authored-by: copilot", vendor: "GitHub Copilot" },
  { kind: "branch_prefix", value: "codex/", vendor: "OpenAI Codex" },
  { kind: "branch_prefix", value: "cursor/", vendor: "Cursor agent" },
  { kind: "login", value: "cursor[bot]", vendor: "Cursor agent" },
  { kind: "login", value: "devin-ai-integration[bot]", vendor: "Devin" },
  { kind: "login", value: "google-labs-jules[bot]", vendor: "Google Jules" },
  { kind: "login", value: "codegen-sh[bot]", vendor: "Codegen" },
  { kind: "branch_prefix", value: "claude/", vendor: "Claude Code" },
  { kind: "login", value: "claude[bot]", vendor: "Claude Code" },
  { kind: "email", value: "noreply@anthropic.com", vendor: "Claude Code" },
  { kind: "trailer", value: "generated with [claude code]", vendor: "Claude Code" },
  { kind: "trailer", value: "<noreply@anthropic.com>", vendor: "Claude Code" },
].map((r) => ({ ...r, kind: r.kind as AgentSignalKind, builtIn: true }));

export interface ChangeFacts {
  pullRequestAuthor: string | null;
  headBranch: string | null;
  pullRequestBody: string | null;
  commits: Array<{ authorEmail: string | null; authorLogin: string | null; committerEmail: string | null; committerLogin: string | null; message: string | null }>;
}

export interface DetectedAgent { vendor: string; signals: Array<{ kind: AgentSignalKind; value: string; where: string }> }

const MAX_VALUE = 200;

/** Validates a workspace-added identity; null when it can't be used. */
export function normalizeAgentIdentity(input: { kind?: unknown; value?: unknown; vendor?: unknown }): AgentIdentityRule | null {
  const kind = input.kind;
  if (kind !== "login" && kind !== "branch_prefix" && kind !== "email" && kind !== "trailer") return null;
  const value = typeof input.value === "string" ? input.value.trim() : "";
  const vendor = typeof input.vendor === "string" ? input.vendor.trim() : "";
  if (value.length < 3 || value.length > MAX_VALUE || !vendor || vendor.length > 80) return null;
  if (/[\r\n]/.test(value) || /[\r\n]/.test(vendor)) return null;
  // A prefix must name a folder of branches (codex/), so it can't match every branch.
  if (kind === "branch_prefix" && !value.endsWith("/")) return null;
  return { kind, value, vendor };
}

function emailMatches(email: string | null, rule: string): boolean {
  if (!email) return false;
  const e = email.trim().toLowerCase();
  const r = rule.toLowerCase();
  // "+copilot@users.noreply.github.com" style rules match the end of an address; others match it whole.
  return r.startsWith("+") || r.startsWith("@") ? e.endsWith(r) : e === r;
}

function trailerLines(message: string | null): string[] {
  return (message ?? "").split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter(Boolean);
}

export function detectAgents(facts: ChangeFacts, extra: readonly AgentIdentityRule[] = []): DetectedAgent[] {
  const rules = [...BUILT_IN_AGENT_IDENTITIES, ...extra];
  const found = new Map<string, DetectedAgent>();
  const add = (rule: AgentIdentityRule, where: string) => {
    const agent = found.get(rule.vendor) ?? { vendor: rule.vendor, signals: [] };
    if (!agent.signals.some((s) => s.kind === rule.kind && s.value === rule.value && s.where === where)) agent.signals.push({ kind: rule.kind, value: rule.value, where });
    found.set(rule.vendor, agent);
  };
  for (const rule of rules) {
    const v = rule.value.toLowerCase();
    if (rule.kind === "login") {
      if (facts.pullRequestAuthor?.toLowerCase() === v) add(rule, "opened the pull request");
      for (const c of facts.commits) {
        if (c.authorLogin?.toLowerCase() === v) add(rule, "commit author");
        if (c.committerLogin?.toLowerCase() === v) add(rule, "committer");
      }
    } else if (rule.kind === "branch_prefix") {
      if (facts.headBranch?.toLowerCase().startsWith(v)) add(rule, `branch ${facts.headBranch}`);
    } else if (rule.kind === "email") {
      for (const c of facts.commits) {
        if (emailMatches(c.authorEmail, rule.value)) add(rule, "commit author");
        if (emailMatches(c.committerEmail, rule.value)) add(rule, "committer");
      }
    } else {
      if (trailerLines(facts.pullRequestBody).some((l) => l.includes(v))) add(rule, "pull request description");
      if (facts.commits.some((c) => trailerLines(c.message).some((l) => l.includes(v)))) add(rule, "commit message");
    }
  }
  return [...found.values()].sort((a, b) => a.vendor.localeCompare(b.vendor));
}

/** One line for messages and records: "OpenAI Codex (branch codex/fix-login), Devin (opened the pull request)". */
export function describeAgents(agents: DetectedAgent[]): string {
  return agents.map((a) => `${a.vendor} (${[...new Set(a.signals.map((s) => s.where))].join(", ")})`).join(", ");
}
