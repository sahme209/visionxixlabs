/**
 * Staged blast radius (pure). A production change reaches a small share of the fleet first, bakes,
 * and only then widens. CrowdStrike's July 2024 content update went to every Windows host at once;
 * this gate makes that shape of change impossible without a two-person emergency bypass.
 *
 * Environment tags configure it (defaults apply to production; other tiers are not staged unless tagged):
 * - `blast-first:N`  largest share (1..100) a first stage may reach. Production default 10.
 * - `bake:M`         minutes the previous stage must have run healthily before widening. Production default 15.
 * - `blast:off`      turns staging off for this environment (recorded as a reason on every change).
 */

export interface StagePolicy { staged: boolean; firstStageMaxPercent: number; bakeMinutes: number }

export function stagePolicyFor(tier: string, tags: readonly string[]): StagePolicy {
  const num = (key: string, min: number, max: number) => {
    const t = tags.find((x) => x.startsWith(`${key}:`));
    const n = t ? Number(t.slice(key.length + 1)) : NaN;
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
  const first = num("blast-first", 1, 100);
  const bake = num("bake", 0, 10_080);
  const off = tags.includes("blast:off");
  const staged = !off && (tier === "prod" || first !== null || bake !== null);
  return { staged, firstStageMaxPercent: first ?? 10, bakeMinutes: bake ?? (tier === "prod" ? 15 : 0) };
}

/** An earlier stage of the same content to the same target in the same environment. */
export interface PriorStage { blastRadiusPercent: number; status: string; appliedAt: Date | null; outcomeAt: Date | null }

export type StageDecision =
  | { ok: true; stage: "first" | "widen" | "unstaged"; previousPercent: number | null }
  | { ok: false; reason: "first_stage_too_wide" | "previous_stage_halted" | "previous_stage_failed" | "previous_stage_not_applied" | "bake_time_not_elapsed" | "stage_not_wider"; detail: string; readyAt?: string };

export function decideStage(input: { policy: StagePolicy; blastRadiusPercent: number; priorStages: readonly PriorStage[]; now: Date }): StageDecision {
  if (!input.policy.staged) return { ok: true, stage: "unstaged", previousPercent: null };
  const prior = [...input.priorStages];
  const bad = prior.find((s) => s.status === "halted" || s.status === "rolled_back");
  if (bad) return { ok: false, reason: "previous_stage_halted", detail: `an earlier stage of this change was ${bad.status === "halted" ? "halted by its health check" : "rolled back"}; submit a fixed change` };
  if (prior.some((s) => s.status === "failed")) return { ok: false, reason: "previous_stage_failed", detail: "an earlier stage of this change failed" };
  const applied = prior.filter((s) => s.status === "applied" && s.appliedAt);
  if (applied.length === 0) {
    if (prior.some((s) => s.status === "allowed" || s.status === "awaiting_approval")) {
      if (input.blastRadiusPercent <= input.policy.firstStageMaxPercent) return { ok: true, stage: "first", previousPercent: null };
      return { ok: false, reason: "previous_stage_not_applied", detail: "the first stage of this change has not been applied yet" };
    }
    if (input.blastRadiusPercent > input.policy.firstStageMaxPercent) return { ok: false, reason: "first_stage_too_wide", detail: `a first stage may reach at most ${input.policy.firstStageMaxPercent}% here; you asked for ${input.blastRadiusPercent}%` };
    return { ok: true, stage: "first", previousPercent: null };
  }
  const widest = applied.reduce((a, b) => (b.blastRadiusPercent > a.blastRadiusPercent ? b : a));
  if (input.blastRadiusPercent <= widest.blastRadiusPercent) return { ok: false, reason: "stage_not_wider", detail: `${widest.blastRadiusPercent}% already runs this change; a new stage must reach more` };
  const readyAt = new Date(widest.appliedAt!.getTime() + input.policy.bakeMinutes * 60_000);
  if (readyAt > input.now) return { ok: false, reason: "bake_time_not_elapsed", detail: `the ${widest.blastRadiusPercent}% stage needs ${input.policy.bakeMinutes} minutes of healthy running before widening`, readyAt: readyAt.toISOString() };
  return { ok: true, stage: "widen", previousPercent: widest.blastRadiusPercent };
}
