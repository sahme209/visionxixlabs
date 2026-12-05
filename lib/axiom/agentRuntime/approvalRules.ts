/**
 * Plain-language approval rules for the Agent ("Allow without asking" /
 * "Always ask"), chosen by the person in the desktop app.
 *
 * Pure kernel (no I/O). A person's rules can only make the Agent STRICTER:
 * they turn a Build-mode write that would run straight away into a proposal
 * the person approves first. They can never relax a workspace setting, an
 * admin's tool list, or the gates that always need a person (merging,
 * UAT/staging/production deploys, CI/CD files, branches the Agent doesn't own).
 */

export type AgentAskFirstRule = "branches" | "commits" | "pull_requests";

export const AGENT_ASK_FIRST_RULES: readonly AgentAskFirstRule[] = ["branches", "commits", "pull_requests"];

const RULE_BY_TOOL: Readonly<Record<string, AgentAskFirstRule>> = {
  create_github_branch: "branches",
  commit_github_file: "commits",
  commit_github_files: "commits",
  open_github_pull_request: "pull_requests",
};

/** The rule that covers one Build-mode write, or null when no person rule applies. */
export function askFirstRuleFor(toolName: string): AgentAskFirstRule | null {
  return RULE_BY_TOOL[toolName] ?? null;
}

/**
 * Parses the client's "Always ask" list. Absent means no extra rules. Anything
 * malformed is refused (null) rather than silently ignored, so a broken client
 * can't quietly drop a person's "Always ask" choice.
 */
export function parseAskFirstRules(value: unknown): AgentAskFirstRule[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > AGENT_ASK_FIRST_RULES.length) return null;
  const rules: AgentAskFirstRule[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !(AGENT_ASK_FIRST_RULES as readonly string[]).includes(item)) return null;
    if (!rules.includes(item as AgentAskFirstRule)) rules.push(item as AgentAskFirstRule);
  }
  return rules;
}

export const AGENT_ASK_FIRST_RULE_TEXT: Record<AgentAskFirstRule, { label: string; proposal: string }> = {
  branches: {
    label: "Create its own v19/ working branches",
    proposal: "You asked to approve new branches first.",
  },
  commits: {
    label: "Write code on its v19/ branches",
    proposal: "You asked to approve code changes first.",
  },
  pull_requests: {
    label: "Open pull requests from its v19/ branches",
    proposal: "You asked to approve pull requests first.",
  },
};

/** What always runs without asking, and what always waits for a person, whatever the rules say. */
export const AGENT_FIXED_RULES = {
  alwaysAllowed: [
    "Read your repositories, checks and deployments",
    "Search the web and read pages",
  ],
  alwaysAsks: [
    "Merging into the default branch",
    "Deploying to UAT, staging or production",
    "Changing CI/CD or automation files",
    "Anything outside its own v19/ branches",
  ],
} as const;
