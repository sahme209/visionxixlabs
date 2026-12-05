/**
 * Several Agents at once. Each open agent is its own chat session that keeps
 * working while you look at another one; the dashboard lists them so the ones
 * waiting on you come first.
 */
export const MAX_FLEET_AGENTS = 8;

export type AgentSessionState = "needs_you" | "working" | "idle";

export interface AgentSessionStatus {
  conversationId: string | null;
  title: string | null;
  state: AgentSessionState;
  /** One short line: what it is doing, what it needs, or how it ended. */
  detail: string;
}

export interface AgentSessionSignals {
  conversationId: string | null;
  title: string | null;
  sending: boolean;
  driving: boolean;
  awaitingApproval: boolean;
  problem: string | null;
  activity: string | null;
  lastReply: string | null;
}

function oneLine(text: string, max = 110): string {
  const line = text.replace(/[#*_`>]/g, "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

export function agentSessionStatus(signals: AgentSessionSignals): AgentSessionStatus {
  const base = { conversationId: signals.conversationId, title: signals.title };
  if (signals.awaitingApproval) return { ...base, state: "needs_you", detail: "Waiting for your approval" };
  if (signals.sending || signals.driving) return { ...base, state: "working", detail: signals.driving ? "Operating the app" : signals.activity ?? "Thinking…" };
  if (signals.problem) return { ...base, state: "needs_you", detail: oneLine(signals.problem) };
  return { ...base, state: "idle", detail: signals.lastReply ? oneLine(signals.lastReply) : "Ready" };
}

const ORDER: Record<AgentSessionState, number> = { needs_you: 0, working: 1, idle: 2 };

/** Needs you first, then working, then idle; ties keep the order they were opened in. */
export function sortFleet<T extends { status?: AgentSessionStatus | null; opened: number }>(agents: readonly T[]): T[] {
  return [...agents].sort((a, b) => (ORDER[a.status?.state ?? "idle"] - ORDER[b.status?.state ?? "idle"]) || a.opened - b.opened);
}

export function fleetCounts(statuses: ReadonlyArray<AgentSessionStatus | null | undefined>): Record<AgentSessionState, number> {
  const counts: Record<AgentSessionState, number> = { needs_you: 0, working: 0, idle: 0 };
  for (const status of statuses) counts[status?.state ?? "idle"] += 1;
  return counts;
}

export const AGENT_STATE_LABEL: Record<AgentSessionState, string> = { needs_you: "Needs you", working: "Working", idle: "Idle" };
