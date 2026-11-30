/**
 * Tenant fan-out progress (parity: Octopus tenanted deployments, Harness multi-service rollouts). Pure.
 *
 * For one commit of one repository and a tag selector such as `tenant:*`, shows where the release is:
 * each matching environment is deployed, failed, running, ready, or waiting (with the ring gate's own
 * reason), and each ring is done, in progress, ready or waiting. "Ready" uses exactly the ring gate the
 * deploy route enforces (previous ring, rollout:all, halts after a failure, batch:K), so the plan and the
 * refusal can never disagree. Planning never deploys: each environment is deployed on its own, with all
 * of its own gates.
 */
import { planFanOut, type TaggedEnvironment } from "./environmentTags";
import { decideRingGate, ringOf, type RingGateReason } from "./ringGate";

export type EnvRolloutState = "deployed" | "failed" | "running" | "ready" | "waiting";
export type RingState = "done" | "in_progress" | "ready" | "waiting";
export interface RolloutEnvironment { id: string; name: string; tier: string; state: EnvRolloutState; executionId: string | null; waitingFor?: RingGateReason; detail?: string }
export interface RolloutRing { ring: number | null; state: RingState; environments: RolloutEnvironment[] }
export interface FanOutStatus { rings: RolloutRing[]; matched: number; nextRing: number | null | "none"; complete: boolean }
type Execution = { id: string; environmentId: string; status: string; conclusion: string | null; createdAt: Date };

export function fanOutStatus(input: {
  /** Every environment in the workspace (ring membership counts all of them, as the gate does). */
  environments: readonly TaggedEnvironment[];
  selector: string;
  /** Executions of exactly this repository and commit, any environment. */
  executions: readonly Execution[];
}): { ok: true; status: FanOutStatus } | { ok: false; error: "selector_invalid" } {
  const planned = planFanOut(input.environments, input.selector);
  if (!planned.ok) return planned;
  const latest = new Map<string, Execution>();
  for (const e of input.executions) { const seen = latest.get(e.environmentId); if (!seen || e.createdAt > seen.createdAt) latest.set(e.environmentId, e); }
  const inRing = (n: number) => input.environments.filter((e) => ringOf(e.tags) === n).map((e) => ({ id: e.id, tags: [...e.tags] }));
  const envState = (e: TaggedEnvironment): RolloutEnvironment => {
    const last = latest.get(e.id);
    const base = { id: e.id, name: e.name, tier: e.tier, executionId: last?.id ?? null };
    if (last?.status === "completed") return { ...base, state: last.conclusion === "success" ? "deployed" : "failed" };
    if (last) return { ...base, state: "running" };
    const ring = ringOf(e.tags);
    const gate = decideRingGate({ environmentId: e.id, tags: e.tags, previousRing: ring && ring > 0 ? inRing(ring - 1) : [], sameRing: ring === null ? [] : inRing(ring), executions: input.executions });
    return gate.ok ? { ...base, state: "ready" } : { ...base, state: "waiting", waitingFor: gate.reason, ...(gate.detail ? { detail: gate.detail } : {}) };
  };
  let nextRing: number | null | "none" = "none";
  const rings: RolloutRing[] = planned.plan.rings.map((r) => {
    const environments = r.environments.map(envState);
    const state: RingState = environments.every((e) => e.state === "deployed") ? "done"
      : environments.some((e) => e.state === "running" || e.state === "deployed" || e.state === "failed") ? "in_progress"
      : environments.some((e) => e.state === "ready") ? "ready" : "waiting";
    if (nextRing === "none" && environments.some((e) => e.state === "ready")) nextRing = r.ring;
    return { ring: r.ring, state, environments };
  });
  return { ok: true, status: { rings, matched: planned.plan.matched, nextRing, complete: rings.every((r) => r.state === "done") } };
}
