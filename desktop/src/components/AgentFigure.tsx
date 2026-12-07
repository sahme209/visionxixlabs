import "./AgentFigure.css";
import type { AgentSessionStatus } from "../lib/agentFleet";

/** What the Agent is doing, shown only by the colour and motion of the light inside the capsule. */
export type AgentFigureState = "idle" | "thinking" | "working" | "waiting" | "done" | "blocked";

export const AGENT_FIGURE_LABEL: Record<AgentFigureState, string> = {
  idle: "Ready",
  thinking: "Thinking",
  working: "Working",
  waiting: "Waiting for your approval",
  done: "Done",
  blocked: "Needs attention",
};

/** The figure state for a fleet status: approval → waiting, any other "needs you" → blocked, thinking vs. doing. */
export function agentFigureState(status: Pick<AgentSessionStatus, "state" | "detail"> | null | undefined): AgentFigureState {
  if (!status) return "idle";
  if (status.state === "needs_you") return /approval/i.test(status.detail) ? "waiting" : "blocked";
  if (status.state === "working") return /^thinking/i.test(status.detail) ? "thinking" : "working";
  return "idle";
}

/**
 * The V19 Agent's figure: the capsule that carries a change along the Flight path, on its track,
 * with one light inside. Original mark (Samir's pick, "C. Capsule"). Decorative by default; pass
 * `label` when the figure is the only place the state is said.
 */
export function AgentFigure({ state, size = 20, label, className }: { state: AgentFigureState; size?: 16 | 20 | 32 | 64; label?: string; className?: string }) {
  const light = state === "waiting" ? <circle className="agent-figure-light" cx="20.5" cy="16" r="2.6" />
    : state === "done" ? <circle className="agent-figure-light" cx="16" cy="16" r="2.6" />
    : state === "blocked" ? <circle className="agent-figure-light" cx="11.5" cy="16" r="2.6" />
    : <rect className="agent-figure-light" x="12.5" y="14.25" width="7" height="3.5" rx="1.75" />;
  return (
    <svg className={`agent-figure${className ? ` ${className}` : ""}`} data-state={state} viewBox="0 0 32 32" width={size} height={size}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      <path className="agent-figure-stroke agent-figure-track" d="M0.5 16 H5" />
      <path className="agent-figure-stroke agent-figure-track agent-figure-ahead" d="M27 16 H31.5" />
      <rect className="agent-figure-stroke agent-figure-capsule" x="6.5" y="10" width="19" height="12" rx="6" />
      {light}
    </svg>
  );
}
