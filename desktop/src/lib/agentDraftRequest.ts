export type HomePlanningIntent = "release" | "rollback" | "issue" | "ask";

export const HOME_DRAFT_MAX_LENGTH = 2000;

export interface HomePlanningContext {
  repository?: string;
  environmentSlug?: string;
}

export interface AgentDraftRequest {
  text: string;
  context: object;
  revision: number;
  identityKey: string;
  /** Send it as soon as the Agent is ready (Home's Ask the Agent and plan hand-off), instead of leaving it in the composer. */
  send?: boolean;
  /** Keep the Agent's current mode (a task dispatched from the Agents dashboard runs in Build, not Ask). */
  keepMode?: boolean;
  /** The repository the hand-off is about (Home's plan target), so the Agent's repository chip matches it. */
  repository?: string;
}

const instructions: Record<HomePlanningIntent, string> = {
  release: "Prepare a release plan for review.",
  rollback: "Prepare a rollback plan for review.",
  issue: "Investigate the issue and distinguish verified findings from hypotheses.",
  ask: "",
};

export function agentDraftText(intent: HomePlanningIntent, value: string, context?: HomePlanningContext): string | undefined {
  const text = value.trim();
  if (!text || text.length > HOME_DRAFT_MAX_LENGTH) return undefined;
  const instruction = instructions[intent];
  const recordedContext = [
    context?.repository && `Workspace repository: ${JSON.stringify(context.repository)}`,
    context?.environmentSlug && `Workspace environment: ${JSON.stringify(context.environmentSlug)}`,
  ].filter(Boolean).join("\n");
  return [instruction, recordedContext, text].filter(Boolean).join("\n\n");
}
