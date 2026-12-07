/**
 * Shared wording for the AI call log, used by both the cockpit page (/control/ai-agents/calls)
 * and the desktop view (Settings → AI → AI calls) so both say the same thing about the same data.
 * Pure: no server or desktop imports, safe for either bundle.
 */

export type AiTone = "green" | "amber" | "red" | "muted";

const ENGINE_LABEL: Record<string, string> = {
  council_voter: "Council voter",
  council_rationale: "Council rationale",
  triage_rationale: "Triage rationale",
  remediation_rationale: "Remediation rationale",
  memory_summary: "Memory summary",
  memory_chat: "Memory chat",
  proactive_suggestion: "Proactive suggestion",
  ad_hoc: "Ad hoc",
  agent_chat: "Agent",
  agent_chat_own_key: "Agent on your own Anthropic key",
  agent_chat_starter: "Agent on free starter actions",
};

export const aiEngineLabel = (name: string): string =>
  ENGINE_LABEL[name] ?? name.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());

/** Call outcomes in plain words. Unknown outcomes read as failed rather than as fine. */
export const AI_OUTCOME: Record<string, { label: string; tone: AiTone }> = {
  ok: { label: "OK", tone: "green" },
  error: { label: "Failed", tone: "red" },
  timeout: { label: "Timed out", tone: "amber" },
  short_circuit: { label: "Paused", tone: "amber" },
};
export const aiOutcome = (outcome: string) => AI_OUTCOME[outcome] ?? AI_OUTCOME.error;

/** Circuit-breaker state as health: what a person needs to know, not the mechanism. */
export const AI_ENGINE_HEALTH: Record<string, { label: string; tone: AiTone; explain: string }> = {
  closed: { label: "Healthy", tone: "green", explain: "Calls go through normally." },
  half_open: { label: "Recovering", tone: "amber", explain: "Paused after errors; V19 is letting a few calls through to test it." },
  open: { label: "Paused after errors", tone: "red", explain: "Calls are paused for a short time after repeated errors." },
};
export const aiEngineHealth = (state: string) => AI_ENGINE_HEALTH[state] ?? AI_ENGINE_HEALTH.open;

/** Colour key for a success rate: green 95% and up, amber 80% and up, red below. */
export const aiRateTone = (pct: number): AiTone => (pct >= 95 ? "green" : pct >= 80 ? "amber" : "red");

/** Success rate over calls that reached the provider (paused calls never did). Null when there were none. */
export function aiSuccessPct(summary: { ok: number; error: number; timeout: number }): number | null {
  const reached = summary.ok + summary.error + summary.timeout;
  return reached === 0 ? null : Math.round((summary.ok / reached) * 100);
}

/** Call time for people: "840 ms", "1.2 s", "14 s". */
export function aiLatencyText(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "Not reported";
  if (ms < 1000) return `${Math.round(ms).toLocaleString("en-US")} ms`;
  return `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} s`;
}
