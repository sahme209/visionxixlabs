/**
 * Which of the Agent's abilities a draft request would use, so the launch screen's Core can light the
 * matching callout while the person types or speaks. A hint for the eye only: it never selects tools,
 * changes the request or decides anything. Plain word matching, no network, no AI call.
 */
export type AgentCoreAbility = "tools" | "connectors" | "helpers" | "watching";

const ABILITY_WORDS: Record<AgentCoreAbility, RegExp> = {
  tools: /\b(build|ship|deploy|fix|add|code|repo(sitory)?|branch|pull request|pr|test|refactor|pipeline|release|merge|rollback)\b/i,
  connectors: /\b(slack|jira|github|gitlab|notion|linear|teams|email|datadog|sentry|pagerduty|connector|connect|ticket)\b/i,
  helpers: /\b(compare|review|audit|investigate|across|every (repo|repository|service)|all (repos|repositories|services)|in parallel)\b/i,
  watching: /\b(every (day|morning|week|weekday|hour|night)|daily|weekly|hourly|schedule|watch|monitor|alert|tell me (if|when)|remind)\b/i,
};

export function agentCoreAbilities(draft: string): AgentCoreAbility[] {
  const text = draft.slice(0, 2000);
  return (Object.keys(ABILITY_WORDS) as AgentCoreAbility[]).filter(ability => ABILITY_WORDS[ability].test(text));
}

export type AgentCoreMode = "idle" | "listening" | "hearing" | "working";

export const AGENT_CORE_LABEL: Record<AgentCoreMode, string> = {
  idle: "Ready",
  listening: "Listening",
  hearing: "Hearing you",
  working: "Working",
};
