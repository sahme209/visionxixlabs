/**
 * Blast field (pure kernel). Draws how far one staged production change has reached: the fleet is a
 * field of dots, the first stage is the centre, and each wider stage is a ring further out. It reads
 * the governed changes the lists already show, grouped into rollouts (same environment, target and
 * content), and the environment's staging rule (lib/changes/blastRadius.ts). It decides nothing.
 *
 * No I/O and no React; blastFieldRender.ts draws the result for the cockpit and the desktop app.
 * Each stage opens a close-up (bfCloseUp): when it was asked for, when it was applied, when its bake
 * ends, to the second.
 */
import { buildCloseUp, type CloseUp, type CloseUpFact, type CloseUpStepInput, type CloseUpTone } from "../closeUp/closeUp";

export interface BfPolicy { staged: boolean; firstStageMaxPercent: number; bakeMinutes: number }
export interface BfChange {
  id: string; environment: string; kind: string; target: string; summary: string; blastRadiusPercent: number;
  status: string; blockedReason: string | null; emergency?: boolean; createdAt: string; appliedAt?: string | null;
  /** Same value for every stage of the same content to the same target. */
  rollout?: string | null;
  stagePolicy?: BfPolicy | null;
}
export interface BfRollout { key: string; environment: string; kind: string; target: string; summary: string; policy: BfPolicy; stages: BfChange[]; lastAt: number }

export type BfStageState = "applied" | "baking" | "approved" | "waiting" | "refused" | "halted" | "failed";
export type BfDotState = "ok" | "run" | "bad" | "pending" | "none";
export interface BfStage { id: string; percent: number; state: BfStageState; title: string; note: string; when: string }
export interface BfRing { id: string; r: number; percent: number; state: BfStageState; progress: number | null; labelX: number; labelY: number }
/** What one stage opens. Turned into a close-up by bfCloseUp. */
export interface BfDetail { title: string; kicker: string; tone: CloseUpTone; steps: CloseUpStepInput[]; facts: CloseUpFact[] }
export interface BfScene {
  size: number; cx: number; cy: number; radius: number;
  dots: Array<{ x: number; y: number; state: BfDotState }>;
  rings: BfRing[]; stages: BfStage[];
  /** Share of the fleet running the change now. */
  reach: number;
  headline: string; sub: string;
  tone: "ok" | "run" | "wait" | "bad" | "none";
  counts: Record<BfDotState, number>;
  /** Keyed by stage id. */
  details: Record<string, BfDetail>;
}

const DOTS = 420;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const LIVE = new Set(["applied", "allowed", "awaiting_approval", "halted", "rolled_back", "failed"]);
const REASON: Record<string, string> = {
  first_stage_too_wide: "the first stage was too wide", bake_time_not_elapsed: "the stage before it had not baked long enough",
  stage_not_wider: "it was no wider than what already runs", previous_stage_halted: "an earlier stage was halted",
  previous_stage_failed: "an earlier stage failed", previous_stage_not_applied: "the first stage was not applied yet",
  contract_violation: "it broke the service contract", production_bypass_only: "emergency bypass only applies to production",
  deploy_approvals_unavailable: "deploy approvals could not be checked",
};
export const refusalText = (reason: string | null) => (reason ? REASON[reason] ?? reason.replaceAll("_", " ") : "refused at the gate");

/** Staged rollouts, most recently active first. A rollout nobody got past the gate with is left to the list. */
export function groupRollouts(changes: readonly BfChange[], max = 4): BfRollout[] {
  const map = new Map<string, BfRollout>();
  for (const c of changes) {
    if (!c.stagePolicy?.staged || c.emergency) continue;
    const key = `${c.environment}\u0000${c.target}\u0000${c.rollout ?? c.id}`;
    const at = Date.parse(c.appliedAt ?? c.createdAt);
    const r = map.get(key) ?? { key, environment: c.environment, kind: c.kind, target: c.target, summary: c.summary, policy: c.stagePolicy, stages: [], lastAt: 0 };
    r.stages.push(c);
    if (Number.isFinite(at)) r.lastAt = Math.max(r.lastAt, at);
    map.set(key, r);
  }
  return [...map.values()]
    .filter((r) => r.stages.some((s) => LIVE.has(s.status)))
    .map((r) => ({ ...r, stages: [...r.stages].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)) }))
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, max);
}

export function buildBlastField(input: { rollout: BfRollout; now: Date; size?: number; formatWhen?: (d: Date) => string; formatTime?: (d: Date) => string }): BfScene {
  const { rollout, now } = input;
  const size = Math.max(240, Math.round(input.size ?? 320));
  const formatWhen = input.formatWhen ?? ((d: Date) => d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }));
  const formatTime = input.formatTime ?? ((d: Date) => d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }));
  const when = (iso: string | null | undefined) => (iso && Number.isFinite(Date.parse(iso)) ? formatWhen(new Date(iso)) : "");
  const cx = size / 2, cy = size / 2, radius = size / 2 - 34;
  const bakeMs = rollout.policy.bakeMinutes * 60_000;

  const applied = rollout.stages.filter((s) => s.status === "applied" && s.appliedAt);
  const widest = applied.reduce<BfChange | null>((a, b) => (!a || b.blastRadiusPercent > a.blastRadiusPercent ? b : a), null);
  const reach = widest?.blastRadiusPercent ?? 0;
  const readyAt = widest ? new Date(Date.parse(widest.appliedAt!) + bakeMs) : null;
  const baking = Boolean(widest && reach < 100 && readyAt && readyAt > now);
  const stopped = rollout.stages.find((s) => s.status === "halted" || s.status === "rolled_back" || s.status === "failed") ?? null;

  const stateOf = (s: BfChange): BfStageState =>
    s.status === "applied" ? (s === widest && baking ? "baking" : "applied")
      : s.status === "allowed" ? "approved" : s.status === "awaiting_approval" ? "waiting"
        : s.status === "blocked" ? "refused" : s.status === "halted" || s.status === "rolled_back" ? "halted" : "failed";

  const stages: BfStage[] = rollout.stages.map((s) => {
    const state = stateOf(s);
    const note = state === "baking" ? `baking, can widen at ${formatTime(readyAt!)}`
      : state === "applied" ? (s === widest && reach >= 100 ? "running everywhere" : s === widest && !stopped ? "baked, ready to widen" : "baked")
        : state === "approved" ? "approved, not applied yet" : state === "waiting" ? "waiting for approval"
          : state === "refused" ? `refused: ${refusalText(s.blockedReason)}`
            : state === "halted" ? (s.status === "rolled_back" ? "rolled back" : "halted by its health check") : "failed";
    return { id: s.id, percent: s.blastRadiusPercent, state, title: `${s.blastRadiusPercent}% of the fleet`, note, when: when(s.appliedAt ?? s.createdAt) };
  });

  const details: Record<string, BfDetail> = {};
  rollout.stages.forEach((s, i) => {
    const state = stages[i].state;
    const share = `${s.blastRadiusPercent}% of the fleet`;
    const steps: CloseUpStepInput[] = [];
    if (state === "refused") steps.push({ at: s.createdAt, label: `Asked for ${share}, refused at the gate`, note: `Refused because ${refusalText(s.blockedReason)}.`, tone: "bad" });
    else steps.push({ at: s.createdAt, label: `Asked for ${share}`, note: s.summary || undefined });
    if (s.appliedAt) steps.push({ at: s.appliedAt, label: `Applied to ${share}`, tone: "ok" });
    if (state === "baking" && readyAt) steps.push({ at: readyAt.toISOString(), label: "Bake ends, the next stage can be submitted", by: "V19, by itself", planned: true });
    if (state === "waiting") steps.push({ label: "An approver decides", planned: true });
    if (state === "approved") steps.push({ label: "Applied by the deploy", planned: true });
    // No time is stored for a halt, a rollback or a failure; the step says so rather than borrow another time.
    if (state === "halted") steps.push({ label: s.status === "rolled_back" ? "Rolled back" : "Halted by its health check", tone: "bad" });
    if (state === "failed") steps.push({ label: "Failed", tone: "bad" });
    details[s.id] = {
      title: `${share} · ${rollout.target}`, kicker: `Stage ${i + 1} of ${rollout.stages.length}`,
      tone: state === "applied" ? "ok" : state === "refused" || state === "halted" || state === "failed" ? "bad" : state === "baking" ? "none" : "wait",
      steps,
      facts: [
        { label: "Environment", value: rollout.environment },
        { label: "What", value: `${rollout.kind.replaceAll("_", " ")} of ${rollout.target}` },
        { label: "Rule here", value: `First stage at most ${rollout.policy.firstStageMaxPercent}%, then ${rollout.policy.bakeMinutes} min healthy before widening` },
        { label: "Change", value: s.id, mono: true },
      ],
    };
  });

  // Dots: a sunflower spiral, so equal areas hold equal shares of the fleet.
  const pending = rollout.stages.filter((s) => s.status === "allowed" || s.status === "awaiting_approval").reduce((m, s) => Math.max(m, s.blastRadiusPercent), 0);
  const stoppedAt = stopped ? stopped.blastRadiusPercent : 0;
  const counts: Record<BfDotState, number> = { ok: 0, run: 0, bad: 0, pending: 0, none: 0 };
  const dots = Array.from({ length: DOTS }, (_, i) => {
    const share = ((i + 0.5) / DOTS) * 100;
    const r = radius * Math.sqrt((i + 0.5) / DOTS);
    const a = i * GOLDEN - Math.PI / 2;
    const cover = applied.filter((s) => s.blastRadiusPercent >= share).reduce<BfChange | null>((m, s) => (!m || s.blastRadiusPercent < m.blastRadiusPercent ? s : m), null);
    const state: BfDotState = cover ? (cover === widest && baking ? "run" : "ok") : share <= stoppedAt ? "bad" : share <= pending ? "pending" : "none";
    counts[state] += 1;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), state };
  });

  // One ring per distinct share, the most telling state winning; refused requests keep their own ring.
  const rank: Record<BfStageState, number> = { halted: 6, failed: 5, baking: 4, applied: 3, approved: 2, waiting: 2, refused: 1 };
  const byPercent = new Map<number, BfStage>();
  for (const s of stages) { const have = byPercent.get(s.percent); if (!have || rank[s.state] > rank[have.state]) byPercent.set(s.percent, s); }
  const rings: BfRing[] = [...byPercent.values()].sort((a, b) => a.percent - b.percent).map((s, i) => {
    const r = radius * Math.sqrt(Math.min(100, s.percent) / 100);
    const angle = (-38 + (i % 2) * 76) * (Math.PI / 180);
    const progress = s.state === "baking" && bakeMs > 0 ? Math.max(0, Math.min(1, (now.getTime() - Date.parse(widest!.appliedAt!)) / bakeMs)) : null;
    return { id: s.id, r, percent: s.percent, state: s.state, progress, labelX: cx + (r + 8) * Math.cos(angle), labelY: cy + (r + 8) * Math.sin(angle) + 4 };
  });

  const first = `first stage at most ${rollout.policy.firstStageMaxPercent}%`;
  const rule = `${first}, ${rollout.policy.bakeMinutes} min of healthy running before each wider stage`;
  const headline = stopped ? `${stopped.status === "rolled_back" ? "Rolled back" : stopped.status === "failed" ? "Failed" : "Halted"} at ${stopped.blastRadiusPercent}%`
    : reach >= 100 ? "Running everywhere" : reach > 0 ? `Running on ${reach}% of the fleet` : pending > 0 ? "Nothing applied yet" : "Refused at the gate";
  const sub = stopped ? "It cannot widen. A fixed change starts again from the first stage."
    : baking ? `Baking. It can widen at ${formatTime(readyAt!)}.`
      : reach >= 100 ? "It widened one baked stage at a time."
        : reach > 0 ? "Baked. The next stage can be submitted now."
          : pending > 0 ? (rollout.stages.some((s) => s.status === "allowed") ? "The first stage is past the gate and waits to be applied." : "The first stage waits for approval.") : `Rule here: ${rule}.`;
  const tone: BfScene["tone"] = stopped ? "bad" : baking ? "run" : reach > 0 ? "ok" : pending > 0 ? "wait" : "none";
  return { size, cx, cy, radius, dots, rings, stages, reach, headline, sub, tone, counts, details };
}

/** The close-up for one stage of a staged change: each recorded moment, and the moment its bake ends. */
/** The close-up's button: what the viewer goes to that stage's row for. */
export function bfOpenLabel(state: BfStageState | undefined): string {
  return state === "refused" ? "See why it was refused" : state === "halted" || state === "failed" ? "See what stopped it" : state === "waiting" ? "See what it waits for" : "See this change in the list";
}

export function bfCloseUp(scene: BfScene, stageId: string, now: Date, timeZone?: string): CloseUp | null {
  const d = scene.details[stageId];
  return d ? buildCloseUp({ id: stageId, title: d.title, kicker: d.kicker, tone: d.tone, steps: d.steps, facts: d.facts, now, timeZone }) : null;
}

/** The arc that shows how far a baking stage is through its bake time, starting at the top. */
export function bakeArc(cx: number, cy: number, r: number, progress: number): string {
  const p = Math.max(0.001, Math.min(0.999, progress));
  const a = p * 2 * Math.PI - Math.PI / 2;
  return `M${cx} ${cy - r} A${r} ${r} 0 ${p > 0.5 ? 1 : 0} 1 ${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
}
