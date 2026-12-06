/**
 * Helper agents, like Claude Code's subagents: the Agent can hand up to three independent side
 * questions to helpers that work in parallel and report back. Helpers only read: they run in
 * Inspect mode with low-risk tools, a few steps each, never start helpers of their own, never
 * create routines, and never propose or make a change. Each helper's model calls are paid from
 * AI credits like any other step.
 */

export const HELPER_AGENT_TOOL = "run_helper_agents";
export const MAX_HELPER_AGENTS = 3;
export const HELPER_AGENT_STEPS = 4;
export const HELPER_ANSWER_MAX_CHARS = 4_000;
const TITLE_MAX = 80;
const INSTRUCTION_MAX = 2_000;

export interface HelperTask { title: string; instruction: string }

export function parseHelperTasks(args: Record<string, unknown>): { ok: true; tasks: HelperTask[] } | { ok: false; error: string } {
  const raw = args.tasks;
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: "helper_tasks_required" };
  if (raw.length > MAX_HELPER_AGENTS) return { ok: false, error: "too_many_helper_tasks" };
  const tasks: HelperTask[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return { ok: false, error: "invalid_helper_task" };
    const { title, instruction } = entry as Record<string, unknown>;
    if (typeof instruction !== "string" || !instruction.trim() || instruction.length > INSTRUCTION_MAX) return { ok: false, error: "invalid_helper_task" };
    const name = typeof title === "string" && title.trim() ? title.trim().slice(0, TITLE_MAX) : instruction.trim().split("\n")[0].slice(0, TITLE_MAX);
    tasks.push({ title: name, instruction: instruction.trim() });
  }
  return { ok: true, tasks };
}

export type HelperOutcome = { ok: true; answer: string; steps?: number } | { ok: false; error: string };

/** Runs every helper at once; one failing never stops the others. */
export async function runHelperAgents(tasks: readonly HelperTask[], runOne: (task: HelperTask, index: number) => Promise<HelperOutcome>): Promise<{ helpers: Array<{ title: string; ok: boolean; answer?: string; error?: string }>; note: string }> {
  const settled = await Promise.allSettled(tasks.map((task, index) => runOne(task, index)));
  const helpers = settled.map((outcome, index) => {
    const title = tasks[index].title;
    if (outcome.status === "rejected") {
      if (outcome.reason instanceof Error && outcome.reason.name === "AbortError") throw outcome.reason;
      return { title, ok: false, error: "helper_failed" };
    }
    if (!outcome.value.ok) return { title, ok: false, error: outcome.value.error };
    const answer = outcome.value.answer.length > HELPER_ANSWER_MAX_CHARS ? `${outcome.value.answer.slice(0, HELPER_ANSWER_MAX_CHARS)}…` : outcome.value.answer;
    return { title, ok: true, answer };
  });
  return { helpers, note: "Helper answers are research from read-only helper agents. Check them against the evidence before relying on them, and say which parts came from a helper." };
}

/** The read-only tools a helper may use: low risk, not routines, not helpers. */
export function helperToolNames(registry: ReadonlyArray<{ name: string; riskLevel: string }>, excluded: ReadonlySet<string>): string[] {
  return registry.filter(tool => tool.riskLevel === "low" && tool.name !== HELPER_AGENT_TOOL && !excluded.has(tool.name)).map(tool => tool.name);
}
