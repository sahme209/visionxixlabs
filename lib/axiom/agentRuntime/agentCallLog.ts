/**
 * Puts the Agent's own model calls in the workspace AI call log (cockpit AI & Agents → AI call log,
 * desktop Settings → AI → AI calls), so an admin can see that the Agent ran, on which model, and
 * whether the workspace's own Anthropic key or V19's hosted lane answered.
 *
 * Best-effort: a log write never delays, fails or changes a model call. Only calls that reached a
 * model are written. A person pressing Stop and a refusal before the call (no credit, AI switched
 * off, a rejected key) are not model failures and are left out, so they cannot pause the feature.
 */
import "server-only";

import { prisma } from "@/lib/db";
import { persistAiCallLog, type AiCallLogRepo } from "@/lib/releaseops/aiCallLogResponder";
import { agentCallLogRow, type AgentCallLane } from "./agentCallLogRow";

export type { AgentCallLane } from "./agentCallLogRow";

/** sent: set just before the request leaves for the model; a failure before that is not a model failure. */
export interface AgentCallNote { lane: AgentCallLane; model: string | null; sent: boolean }

type Usage = { promptTokens?: number; completionTokens?: number; totalTokens?: number } | null | undefined;

export async function loggedAgentCall<R extends object>(
  organizationId: string,
  note: AgentCallNote,
  run: () => Promise<R>,
  deps: { repo?: AiCallLogRepo; now?: () => number } = {},
): Promise<R> {
  const now = deps.now ?? Date.now;
  const started = now();
  const write = (outcome: { ok: true; usage: Usage } | { ok: false; error: unknown }) => {
    const row = agentCallLogRow({ organizationId, lane: note.lane, model: note.model, latencyMs: now() - started, outcome });
    if (!row) return Promise.resolve(null);
    return persistAiCallLog(deps.repo ?? (prisma as unknown as AiCallLogRepo), row).catch(() => null);
  };
  let result: R;
  try {
    result = await run();
  } catch (error) {
    if (note.sent) await write({ ok: false, error });
    throw error;
  }
  await write({ ok: true, usage: (result as { usage?: Usage }).usage });
  return result;
}
