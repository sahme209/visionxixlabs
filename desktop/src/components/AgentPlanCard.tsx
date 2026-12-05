import { Check, Circle, Loader2 } from "lucide-react";

/** The Agent's to-do list, like Claude Code's and Codex's plan. Shows only what the Agent recorded; it never runs anything. */
export type PlanStep = { text: string; status: "pending" | "in_progress" | "completed" };
export const isPlanAction = (action: { toolName: string }) => action.toolName === "update_plan";

/** Pure: the newest valid plan the Agent recorded, or null. */
export function latestAgentPlan(actions: ReadonlyArray<{ id?: string; toolName: string; status: string; resultJson?: unknown }>): PlanStep[] | null {
  for (let index = actions.length - 1; index >= 0; index -= 1) {
    const action = actions[index];
    if (!isPlanAction(action) || action.status !== "executed") continue;
    const result = action.resultJson && typeof action.resultJson === "object" ? action.resultJson as { kind?: unknown; steps?: unknown } : null;
    if (result?.kind !== "agent_plan" || !Array.isArray(result.steps)) continue;
    const steps = result.steps.filter((step): step is PlanStep => Boolean(step) && typeof step === "object"
      && typeof (step as PlanStep).text === "string" && ["pending", "in_progress", "completed"].includes((step as PlanStep).status));
    if (steps.length > 0) return steps.slice(0, 12);
  }
  return null;
}

export function AgentPlanCard({ steps, live }: { steps: readonly PlanStep[]; live: boolean }) {
  const done = steps.filter(step => step.status === "completed").length;
  return (
    <section aria-label="Agent plan" className="agent-plan rounded-xl border border-white/10 px-4 py-3 text-xs">
      <p className="mb-2 flex items-center justify-between text-zinc-300"><span>Plan</span><span className="text-zinc-500">{done} of {steps.length} done</span></p>
      <ol className="agent-plan-steps">
        {steps.map((step, index) => <li key={`${index}-${step.text}`} className={`agent-plan-step agent-plan-step-${step.status}`}>
          {step.status === "completed" ? <Check size={12} aria-hidden="true" /> : step.status === "in_progress" && live ? <Loader2 size={12} className="agent-step-spin" aria-hidden="true" /> : <Circle size={10} aria-hidden="true" />}
          <span>{step.text}</span>
          <span className="sr-only">{step.status === "completed" ? " (done)" : step.status === "in_progress" ? " (in progress)" : " (to do)"}</span>
        </li>)}
      </ol>
    </section>
  );
}
