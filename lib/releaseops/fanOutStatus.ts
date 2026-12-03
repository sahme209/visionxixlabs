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
import { decideRingGate, previousRingNumber, ringOf, type RingGateReason } from "./ringGate";
import { changeWindowGate } from "./releaseGates";
import { promotionSourceMissingDetail, type PromotionSource } from "./fanOutPromotion";

export type EnvRolloutState = "deployed" | "rolled_back" | "failed" | "running" | "ready" | "waiting";
export type RingState = "done" | "in_progress" | "ready" | "waiting";
export interface RolloutEnvironment {
  id: string; name: string; tier: string; state: EnvRolloutState; executionId: string | null;
  waitingFor?: RingGateReason | "deployment_freeze_active" | "outside_change_window" | "change_window_unreadable" | "promotion_source_missing"; detail?: string;
  /** Set when the environment's branch policy only accepts promotions: the deployment a ring deploy promotes. */
  promotion?: NonNullable<PromotionSource>;
}
export interface RolloutRing { ring: number | null; state: RingState; environments: RolloutEnvironment[] }
export interface FanOutStatus { rings: RolloutRing[]; matched: number; nextRing: number | null | "none"; complete: boolean }
type Execution = { id: string; environmentId: string; status: string; conclusion: string | null; createdAt: Date; sourceCommitSha?: string | null };

export function fanOutStatus(input: {
  /** Every environment in the workspace (ring membership counts all of them, as the gate does). */
  environments: ReadonlyArray<TaggedEnvironment & { changeWindowRuleJson?: unknown }>;
  selector: string;
  /** Executions of this repository (any commit), so "deployed" means what each environment runs now. */
  executions: readonly Execution[];
  /** The commit being rolled out. Rows without a commit count as this commit. */
  commitSha?: string;
  now?: Date;
  /** The promotion each environment's branch policy requires for this commit (see autoPromotion.ts). */
  promotionFor?: (environmentId: string) => PromotionSource;
}): { ok: true; status: FanOutStatus } | { ok: false; error: "selector_invalid" } {
  const planned = planFanOut(input.environments, input.selector);
  if (!planned.ok) return planned;
  const isThis = (e: Execution) => !e.sourceCommitSha || !input.commitSha || e.sourceCommitSha === input.commitSha;
  const latest = new Map<string, Execution>();
  const current = new Map<string, Execution>();
  for (const e of input.executions) {
    if (isThis(e)) { const seen = latest.get(e.environmentId); if (!seen || e.createdAt > seen.createdAt) latest.set(e.environmentId, e); }
    if (e.status === "completed" && e.conclusion === "success") { const seen = current.get(e.environmentId); if (!seen || e.createdAt > seen.createdAt) current.set(e.environmentId, e); }
  }
  const windowOf = new Map(input.environments.map((e) => [e.id, e.changeWindowRuleJson]));
  const inRing = (n: number) => input.environments.filter((e) => ringOf(e.tags) === n).map((e) => ({ id: e.id, name: e.name, tags: [...e.tags] }));
  const envState = (e: TaggedEnvironment): RolloutEnvironment => {
    const last = latest.get(e.id);
    const now = current.get(e.id);
    const promotion = input.promotionFor?.(e.id) ?? null;
    const base = { id: e.id, name: e.name, tier: e.tier, executionId: last?.id ?? null, ...(promotion ? { promotion } : {}) };
    if (now && isThis(now)) return { ...base, state: "deployed" };
    if (last && last.status !== "completed") return { ...base, state: "running" };
    if (last?.status === "completed" && last.conclusion !== "success") return { ...base, state: "failed" };
    const rolledBack = last?.status === "completed" && last.conclusion === "success";
    // Ready means every gate the deploy checks before GitHub would pass: the window and freezes, then rings.
    const window = changeWindowGate(windowOf.get(e.id) ?? null, input.now ?? new Date());
    if (!window.ok) return { ...base, state: rolledBack ? "rolled_back" : "waiting", waitingFor: window.error as never };
    const ring = ringOf(e.tags);
    const prevNumber = ring && ring > 0 ? previousRingNumber(ring, input.environments) : null;
    const gate = decideRingGate({ environmentId: e.id, tags: e.tags, previousRing: prevNumber === null ? [] : inRing(prevNumber), previousRingNumber: prevNumber, sameRing: ring === null ? [] : inRing(ring), executions: input.executions, ...(input.commitSha ? { commitSha: input.commitSha } : {}) });
    if (rolledBack) return { ...base, state: "rolled_back", ...(gate.ok ? {} : { waitingFor: gate.reason }) };
    if (!gate.ok) return { ...base, state: "waiting", waitingFor: gate.reason, ...(gate.detail ? { detail: gate.detail } : {}) };
    // A policy that only accepts promotions can't be deployed until its source environment ran this commit.
    if (promotion && !promotion.executionId) return { ...base, state: "waiting", waitingFor: "promotion_source_missing", detail: promotionSourceMissingDetail(promotion.fromEnvironmentName, input.commitSha ?? "this commit") };
    return { ...base, state: "ready" };
  };
  let nextRing: number | null | "none" = "none";
  // A ring never shows "ready" while an earlier ring still has a deployment running: it waits for it to finish.
  let earlierRunning = false;
  const rings: RolloutRing[] = planned.plan.rings.map((r) => {
    const environments = r.environments.map(envState).map((e) => earlierRunning && e.state === "ready"
      ? { ...e, state: "waiting" as const, waitingFor: "previous_ring_not_deployed" as const, detail: "Waiting for the previous ring to finish deploying." }
      : e);
    if (environments.some((e) => e.state === "running")) earlierRunning = true;
    const state: RingState = environments.every((e) => e.state === "deployed") ? "done"
      : environments.some((e) => e.state === "running" || e.state === "deployed" || e.state === "failed" || e.state === "rolled_back") ? "in_progress"
      : environments.some((e) => e.state === "ready") ? "ready" : "waiting";
    if (nextRing === "none" && environments.some((e) => e.state === "ready")) nextRing = r.ring;
    return { ring: r.ring, state, environments };
  });
  // A selector that matches nothing has not completed anything (a typo must not read as done).
  return { ok: true, status: { rings, matched: planned.plan.matched, nextRing, complete: planned.plan.matched > 0 && rings.every((r) => r.state === "done") } };
}
