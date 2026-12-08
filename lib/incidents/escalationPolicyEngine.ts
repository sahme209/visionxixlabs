/**
 * Pure escalation policy engine.
 *
 * Given an incident's age + severity + acknowledgement state, decide
 * which tier of the escalation policy is currently active. Pure /
 * deterministic. Caller is responsible for actually paging — this
 * module just says "who should be paged right now".
 */

export type EscalationTier = "primary" | "secondary" | "manager" | "exec";

export interface PolicyStep {
  tier: EscalationTier;
  /** Minutes since open before this tier takes over. */
  afterMinutes: number;
}

export interface EscalationInput {
  openedAtSec: number;        // unix seconds
  nowSec: number;
  /** Has any operator acked the page? */
  acknowledged: boolean;
  severity: "low" | "medium" | "high" | "critical";
  /** Per-severity policy: list of escalation steps in order. */
  policyBySeverity: Record<EscalationInput["severity"], readonly PolicyStep[]>;
}

export interface EscalationDecision {
  /** Currently active escalation tier (null when acked or severity unknown). */
  activeTier: EscalationTier | null;
  /** Minutes since the incident opened. */
  ageMinutes: number;
  /** Next tier that would take over if not acked, with the deadline. */
  nextTier: EscalationTier | null;
  nextAtMinutes: number | null;
}

export function decideEscalation(input: EscalationInput): EscalationDecision {
  const ageMinutes = Math.max(0, Math.floor((input.nowSec - input.openedAtSec) / 60));

  if (input.acknowledged) {
    return { activeTier: null, ageMinutes, nextTier: null, nextAtMinutes: null };
  }

  const policy = input.policyBySeverity[input.severity];
  if (!policy || policy.length === 0) {
    return { activeTier: null, ageMinutes, nextTier: null, nextAtMinutes: null };
  }

  // Sort defensively by afterMinutes asc.
  const sorted = [...policy].sort((a, b) => a.afterMinutes - b.afterMinutes);

  let active: EscalationTier | null = null;
  let nextTier: EscalationTier | null = null;
  let nextAt: number | null = null;
  for (const step of sorted) {
    if (ageMinutes >= step.afterMinutes) {
      active = step.tier;
    } else {
      nextTier = step.tier;
      nextAt = step.afterMinutes;
      break;
    }
  }
  return { activeTier: active, ageMinutes, nextTier, nextAtMinutes: nextAt };
}

/**
 * Step-based variant used by V19 On-call: steps are minute offsets from when the page was
 * triggered, and the whole policy may repeat when nobody acknowledges. A repeat starts
 * `repeatGapMinutes` after the last step of the previous round. Returns the absolute step index
 * (counted across repeats) that should be paged now, and when the next one takes over.
 */
export interface StepEscalationInput {
  /** Offsets from trigger, ascending, first 0. */
  stepOffsetsMinutes: readonly number[];
  repeatTimes: number;
  ageMinutes: number;
  repeatGapMinutes?: number;
}

export interface StepEscalationDecision {
  /** Absolute index across repeats; step = index % steps. Null when there are no steps. */
  index: number | null;
  /** Minutes since trigger when the next index takes over, or null after the last one. */
  nextAtMinutes: number | null;
}

export function decideEscalationStep(input: StepEscalationInput): StepEscalationDecision {
  const offsets = [...input.stepOffsetsMinutes].sort((a, b) => a - b);
  if (offsets.length === 0) return { index: null, nextAtMinutes: null };
  const gap = Math.max(1, input.repeatGapMinutes ?? 15);
  const cycle = offsets[offsets.length - 1] + gap;
  const rounds = 1 + Math.max(0, Math.min(10, Math.floor(input.repeatTimes)));
  const absolute: number[] = [];
  for (let round = 0; round < rounds; round++) for (const offset of offsets) absolute.push(round * cycle + offset);
  const age = Math.max(0, input.ageMinutes);
  let index = 0;
  for (let i = 0; i < absolute.length; i++) if (absolute[i] <= age) index = i;
  return { index, nextAtMinutes: index + 1 < absolute.length ? absolute[index + 1] : null };
}
