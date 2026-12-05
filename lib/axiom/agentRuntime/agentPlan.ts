/**
 * The Agent's own to-do list for a task, like update_plan in Codex and the
 * to-do list in Claude Code and Cursor. It only records what the Agent says it
 * will do next; it reads nothing, changes nothing and approves nothing.
 */
export type AgentPlanStatus = "pending" | "in_progress" | "completed";
export interface AgentPlanStep { text: string; status: AgentPlanStatus }

export const MAX_AGENT_PLAN_STEPS = 12;
const STATUSES: readonly AgentPlanStatus[] = ["pending", "in_progress", "completed"];

/** Validates a plan the model sent; returns null for anything malformed. */
export function parseAgentPlan(args: unknown): AgentPlanStep[] | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const record = args as Record<string, unknown>;
  if (Object.keys(record).some(key => key !== "steps") || !Array.isArray(record.steps)) return null;
  if (record.steps.length === 0 || record.steps.length > MAX_AGENT_PLAN_STEPS) return null;
  const steps: AgentPlanStep[] = [];
  for (const value of record.steps) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const step = value as Record<string, unknown>;
    if (Object.keys(step).some(key => key !== "text" && key !== "status")) return null;
    if (typeof step.text !== "string" || typeof step.status !== "string") return null;
    const text = step.text.replace(/\s+/g, " ").trim();
    if (!text || text.length > 200 || !(STATUSES as readonly string[]).includes(step.status)) return null;
    steps.push({ text, status: step.status as AgentPlanStatus });
  }
  if (steps.filter(step => step.status === "in_progress").length > 1) return null;
  return steps;
}
