/**
 * Deploy lanes — pure kernel. One deploy at a time per environment, in the order people asked,
 * across every repository and pipeline that deploys there.
 *
 * A lane holds open claims. "turn" and "active" hold the lane (nobody else may start); "waiting"
 * claims queue behind them in request order, rollbacks first. Everything here is a decision over
 * plain data: the store (laneStore.ts) applies the transitions under a per-environment lock.
 *
 * No I/O.
 */

/**
 * off: several deploys at once. one_at_a_time: one deploy on the whole environment at a time.
 * one_per_repository: each repository (or outside pipeline) has its own line on the environment, so two
 * different services may deploy at once but never two deploys of the same one (Harness's default scope).
 */
export type LaneMode = "off" | "one_at_a_time" | "one_per_repository";
export const LANE_MODES: readonly LaneMode[] = ["off", "one_at_a_time", "one_per_repository"];

/** Which line a claim waits in: the whole environment, or its repository's own line. */
export function laneKey(c: Pick<LaneClaim, "repositoryFullName">, mode: LaneMode): string {
  return mode === "one_per_repository" ? c.repositoryFullName.trim().toLowerCase() : "*";
}

/** Only the claims in the same line as `repositoryFullName` (all of them unless the lane is per repository). */
/** True when the environment makes deploys take turns (whole environment or per repository). */
export function lanesOn(mode: LaneMode): boolean {
  return mode !== "off";
}

export function sameLine<T extends LaneClaim>(claims: readonly T[], mode: LaneMode, repositoryFullName: string): T[] {
  if (mode !== "one_per_repository") return claims.slice();
  const key = laneKey({ repositoryFullName }, mode);
  return claims.filter((c) => laneKey(c, mode) === key);
}

/**
 * v19_deploy: a deploy started in V19. github_run: a GitHub Actions run held by the V19 App's protection
 * rule. external_gate: an Azure DevOps, GitLab, Harness or Octopus Deploy run waiting on its V19 gate,
 * already approved in V19 and waiting only for the environment to be free. pipeline: any other pipeline
 * or script (Jenkins, CircleCI, Buildkite, a shell step) that asks for its turn through /api/v1/lanes
 * with its own run key, and says when it is done.
 */
export type LaneSource = "v19_deploy" | "github_run" | "external_gate" | "pipeline";

/** Sources that start themselves when their turn comes (they ask again), so their turn is short. */
function startsItself(c: Pick<LaneClaim, "source">): boolean { return c.source === "v19_deploy" || c.source === "pipeline"; }

/** The outside tools that gate deploys through V19 (lib/externalGates). */
export type ExternalGateProvider = "azure_devops" | "gitlab" | "harness" | "octopus";
export const EXTERNAL_PROVIDER_LABEL: Record<ExternalGateProvider, string> = { azure_devops: "Azure DevOps", gitlab: "GitLab", harness: "Harness", octopus: "Octopus Deploy" };
export function externalProviderLabel(provider: string | null | undefined): string {
  return provider && provider in EXTERNAL_PROVIDER_LABEL ? EXTERNAL_PROVIDER_LABEL[provider as ExternalGateProvider] : "Outside pipeline";
}
export type LaneClaimState = "waiting" | "turn" | "active" | "finished" | "expired" | "released" | "cancelled";
export const OPEN_STATES: readonly LaneClaimState[] = ["waiting", "turn", "active"];
export const HOLDING_STATES: readonly LaneClaimState[] = ["turn", "active"];

export type LaneEndReason =
  | "run_completed" | "deploy_completed" | "hold_expired" | "turn_expired"
  | "released_by_admin" | "cancelled_by_requester" | "lane_switched_off" | "dispatch_failed" | "pipeline_finished";

export type LaneEventKind =
  | "queued" | "turn" | "cleared" | "started" | "finished" | "expired" | "released" | "cancelled" | "conflict" | "setting_changed";

export type LaneConflictKind = "overlap" | "hold_expired" | "released_by_admin";

/** A V19 deploy or pipeline whose turn came must start within this many minutes, or the next one goes. */
export const V19_TURN_MINUTES = 15;
export const MIN_HOLD_MINUTES = 5;
export const MAX_HOLD_MINUTES = 720;
export const DEFAULT_HOLD_MINUTES = 60;

export interface LaneClaim {
  id: string;
  source: LaneSource;
  state: LaneClaimState;
  repositoryFullName: string;
  ref: string | null;
  runId: string | null;
  executionId: string | null;
  actorUserId: string | null;
  actorLabel: string;
  isRollback: boolean;
  requestedAt: Date;
  turnAt: Date | null;
  startedAt: Date | null;
  /** external_gate only: which outside tool and which gate. */
  provider?: string | null;
  externalGateId?: string | null;
  /**
   * The requester's own booked slot on this environment is open now (deploy calendar). Set by the store
   * from the calendar on every read, never stored: a slot holder waits only behind rollbacks.
   */
  inSlot?: boolean;
  /**
   * The environment takes deploys only in a booked slot and no open slot covers this run (deploy
   * calendar round 5). Set by the store on every read, never stored. A held run keeps its place but is
   * passed over: it gets no turn and is not cleared until a slot that covers it opens.
   */
  slotHeld?: boolean;
}

export interface LaneSettings {
  mode: LaneMode;
  maxHoldMinutes: number;
  /** The environment has an approval rule: V19 never clears a GitHub run by itself, a person approves. */
  needsApproval: boolean;
}

export function isLaneMode(value: unknown): value is LaneMode {
  return typeof value === "string" && (LANE_MODES as readonly string[]).includes(value);
}

export function isOpen(c: Pick<LaneClaim, "state">): boolean { return (OPEN_STATES as readonly string[]).includes(c.state); }
export function isHolding(c: Pick<LaneClaim, "state">): boolean { return (HOLDING_STATES as readonly string[]).includes(c.state); }

/** Validate an owner/admin's lane setting. */
export function parseLaneSettings(input: { mode?: unknown; maxHoldMinutes?: unknown }): { ok: true; mode: LaneMode; maxHoldMinutes: number } | { ok: false; error: "invalid_lane_mode" | "invalid_max_hold" } {
  if (!isLaneMode(input.mode)) return { ok: false, error: "invalid_lane_mode" };
  const hold = input.maxHoldMinutes === undefined ? DEFAULT_HOLD_MINUTES : input.maxHoldMinutes;
  if (typeof hold !== "number" || !Number.isInteger(hold) || hold < MIN_HOLD_MINUTES || hold > MAX_HOLD_MINUTES) return { ok: false, error: "invalid_max_hold" };
  return { ok: true, mode: input.mode, maxHoldMinutes: hold };
}

/**
 * Open claims in lane order: holders first, then waiting rollbacks, then people deploying in their own
 * booked slot, then everyone else, each oldest first.
 */
export function laneOrder<T extends LaneClaim>(claims: readonly T[]): T[] {
  const rank = (c: LaneClaim) => (isHolding(c) ? 0 : c.isRollback ? 1 : c.inSlot ? 2 : 3);
  return claims.filter(isOpen).slice().sort((a, b) =>
    rank(a) - rank(b) || a.requestedAt.getTime() - b.requestedAt.getTime() || a.id.localeCompare(b.id));
}

export function holderOf<T extends LaneClaim>(claims: readonly T[]): T | null {
  return laneOrder(claims).find(isHolding) ?? null;
}

/** When a holding claim stops holding the lane by itself. */
export function holdDeadline(c: LaneClaim, settings: Pick<LaneSettings, "maxHoldMinutes">): Date | null {
  if (c.state === "active") return c.startedAt ? new Date(c.startedAt.getTime() + settings.maxHoldMinutes * 60_000) : null;
  if (c.state === "turn") {
    const minutes = startsItself(c) ? V19_TURN_MINUTES : settings.maxHoldMinutes;
    return c.turnAt ? new Date(c.turnAt.getTime() + minutes * 60_000) : null;
  }
  return null;
}

export type LaneAction =
  | { kind: "expire"; claimId: string; reason: "hold_expired" | "turn_expired" }
  | { kind: "turn"; claimId: string }
  /**
   * Tell the run it may go: GitHub through the V19 App's protection rule, an outside tool by reporting
   * its V19 gate as passed.
   */
  | { kind: "clear"; claimId: string }
  | { kind: "cancel"; claimId: string; reason: "lane_switched_off" };

/**
 * What should happen to a lane now. Applied in order. Expiries free the lane, then the head of the
 * queue gets its turn; a GitHub run whose turn it is gets cleared at once unless a person must approve.
 * A GitHub run already in "turn" that was not cleared (GitHub refused or was down) is cleared again.
 * An outside run (external_gate) was approved in V19 before it joined the line, so it is always cleared
 * on its turn, whatever the environment's approval rule.
 */
export function laneStep(claims: readonly LaneClaim[], settings: LaneSettings, now: Date): LaneAction[] {
  if (settings.mode === "one_per_repository") {
    const groups = new Map<string, LaneClaim[]>();
    for (const c of claims) groups.set(laneKey(c, settings.mode), [...(groups.get(laneKey(c, settings.mode)) ?? []), c]);
    return [...groups.values()].flatMap((g) => laneStep(g, { ...settings, mode: "one_at_a_time" }, now));
  }
  const open = laneOrder(claims);
  if (settings.mode === "off") {
    // Switched off: nobody waits any more. Holders finish on their own; waiting GitHub runs go back to
    // whatever answers the protection rule by hand (the run map), waiting V19 deploys just deploy.
    return open.filter((c) => c.state === "waiting").map((c) => ({ kind: "cancel" as const, claimId: c.id, reason: "lane_switched_off" as const }));
  }
  const actions: LaneAction[] = [];
  const clearsItself = (c: LaneClaim) => c.source === "external_gate" || (c.source === "github_run" && !settings.needsApproval);
  let holder: LaneClaim | null = null;
  for (const c of open) {
    if (!isHolding(c)) continue;
    const deadline = holdDeadline(c, settings);
    if (deadline && deadline.getTime() <= now.getTime()) {
      actions.push({ kind: "expire", claimId: c.id, reason: c.state === "turn" ? "turn_expired" : "hold_expired" });
      continue;
    }
    if (!holder) holder = c;
  }
  if (holder) {
    if (holder.state === "turn" && clearsItself(holder) && !holder.slotHeld) actions.push({ kind: "clear", claimId: holder.id });
    return actions;
  }
  const next = open.find((c) => c.state === "waiting" && !c.slotHeld);
  if (next) {
    actions.push({ kind: "turn", claimId: next.id });
    if (clearsItself(next)) actions.push({ kind: "clear", claimId: next.id });
  }
  return actions;
}

export type V19Admission =
  | { kind: "go"; reuseClaimId: string | null }
  | { kind: "wait"; joinClaimId: string | null; holder: LaneClaim | null; position: number; ahead: number };

/**
 * May this person's V19 deploy start now? With the lane off, always. With it on: yes when it is their
 * turn (their own claim holds "turn"), or when nobody holds the lane and nobody is waiting ahead.
 * Otherwise they join the line once (a second try keeps their place).
 */
export function admitV19Deploy(claims: readonly LaneClaim[], settings: Pick<LaneSettings, "mode">, who: { userId: string; repositoryFullName: string; isRollback: boolean; inSlot?: boolean }): V19Admission {
  if (settings.mode === "off") return { kind: "go", reuseClaimId: null };
  const open = laneOrder(sameLine(claims, settings.mode, who.repositoryFullName));
  const mine = open.find((c) => c.source === "v19_deploy" && c.actorUserId === who.userId && c.repositoryFullName === who.repositoryFullName && (c.state === "turn" || c.state === "waiting"));
  if (mine?.state === "turn") return { kind: "go", reuseClaimId: mine.id };
  const holder = open.find(isHolding) ?? null;
  const waiting = open.filter((c) => c.state === "waiting");
  // A rollback only waits for rollbacks; someone in their own booked slot waits for rollbacks and other
  // slot holders; everyone else waits for the whole line.
  const goesBefore = (c: LaneClaim) => (who.isRollback ? c.isRollback : who.inSlot ? c.isRollback || Boolean(c.inSlot) : true);
  if (!holder && !mine) {
    const ahead = waiting.filter(goesBefore);
    if (ahead.length === 0) return { kind: "go", reuseClaimId: null };
  }
  if (mine) {
    const idx = waiting.indexOf(mine);
    return { kind: "wait", joinClaimId: mine.id, holder, position: idx + 1, ahead: idx + (holder ? 1 : 0) };
  }
  const ahead = waiting.filter(goesBefore).length;
  return { kind: "wait", joinClaimId: null, holder, position: ahead + 1, ahead: ahead + (holder ? 1 : 0) };
}

/** Run keys a pipeline names itself with: its CI run id or any string it can say again on a retry. */
export const RUN_KEY = /^[A-Za-z0-9][A-Za-z0-9._:/#@+-]{0,199}$/;

export type PipelineAdmission =
  | { kind: "go"; reuseClaimId: string | null; alreadyHolding: boolean }
  | { kind: "wait"; joinClaimId: string | null; holder: LaneClaim | null; position: number; ahead: number };

/**
 * May a pipeline (its run key on this environment) deploy now? The same line as a V19 deploy: yes with
 * the lane off, when it already holds the lane (a retried step), when its turn came, or when the lane is
 * free with nobody ahead. Otherwise it joins once and keeps its place on every retry.
 */
export function admitPipeline(claims: readonly LaneClaim[], settings: Pick<LaneSettings, "mode">, who: { runKey: string; repositoryFullName: string; isRollback: boolean; inSlot?: boolean }): PipelineAdmission {
  if (settings.mode === "off") return { kind: "go", reuseClaimId: null, alreadyHolding: false };
  const open = laneOrder(sameLine(claims, settings.mode, who.repositoryFullName));
  const mine = open.find((c) => c.source === "pipeline" && c.runId === who.runKey);
  if (mine?.state === "active") return { kind: "go", reuseClaimId: mine.id, alreadyHolding: true };
  if (mine?.state === "turn") return { kind: "go", reuseClaimId: mine.id, alreadyHolding: false };
  const holder = open.find(isHolding) ?? null;
  const waiting = open.filter((c) => c.state === "waiting");
  const goesBefore = (c: LaneClaim) => (who.isRollback ? c.isRollback : who.inSlot ? c.isRollback || Boolean(c.inSlot) : true);
  if (!holder && !mine && waiting.filter(goesBefore).length === 0) return { kind: "go", reuseClaimId: null, alreadyHolding: false };
  if (mine) {
    const idx = waiting.indexOf(mine);
    return { kind: "wait", joinClaimId: mine.id, holder, position: idx + 1, ahead: idx + (holder ? 1 : 0) };
  }
  const ahead = waiting.filter(goesBefore).length;
  return { kind: "wait", joinClaimId: null, holder, position: ahead + 1, ahead: ahead + (holder ? 1 : 0) };
}

export interface PipelineLaneRequest { environment: string; runKey: string; repository: string; ref: string | null; commit: string | null; rollback: boolean }

const ENV_SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const PIPELINE_FIELDS = new Set(["environment", "runKey", "repository", "ref", "commit", "rollback", "result"]);

/** Validate a pipeline's lane request (POST /api/v1/lanes and /api/v1/lanes/finished). */
export function parsePipelineLaneRequest(body: unknown, opts: { finished?: boolean } = {}): { ok: true; value: PipelineLaneRequest & { result: "succeeded" | "failed" | "cancelled" | null } } | { ok: false; detail: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, detail: "The body is a JSON object." };
  const b = body as Record<string, unknown>;
  const extra = Object.keys(b).find((k) => !PIPELINE_FIELDS.has(k));
  if (extra) return { ok: false, detail: `Unknown field: ${extra}.` };
  if (typeof b.environment !== "string" || !ENV_SLUG.test(b.environment)) return { ok: false, detail: "environment is an environment slug, such as production." };
  if (typeof b.runKey !== "string" || !RUN_KEY.test(b.runKey)) return { ok: false, detail: "runKey names this run, up to 200 letters, digits and . _ : / # @ + -, the same on every retry (for example your CI run id)." };
  const text = (k: string, max: number): string | null | false => (b[k] === undefined || b[k] === null ? null : typeof b[k] === "string" && (b[k] as string).trim() && (b[k] as string).length <= max ? (b[k] as string).trim() : false);
  const repository = text("repository", 200);
  if (repository === false || (!opts.finished && !repository)) return { ok: false, detail: "repository is what you deploy, such as acme/api (up to 200 characters)." };
  const ref = text("ref", 200);
  if (ref === false) return { ok: false, detail: "ref is a branch, tag or version, up to 200 characters." };
  const commit = text("commit", 64);
  if (commit === false || (commit && !/^[0-9a-f]{7,64}$/i.test(commit))) return { ok: false, detail: "commit is a hexadecimal commit id." };
  if (b.rollback !== undefined && typeof b.rollback !== "boolean") return { ok: false, detail: "rollback is true or false." };
  if (b.result !== undefined && !(opts.finished && (b.result === "succeeded" || b.result === "failed" || b.result === "cancelled"))) return { ok: false, detail: opts.finished ? "result is succeeded, failed or cancelled." : "result goes to /api/v1/lanes/finished." };
  return { ok: true, value: { environment: b.environment, runKey: b.runKey, repository: repository ?? "", ref, commit, rollback: b.rollback === true, result: (b.result as "succeeded" | "failed" | "cancelled" | undefined) ?? null } };
}

export type ExternalGateAdmission =
  | { kind: "go"; claimId: string | null }
  | { kind: "join" }
  | { kind: "wait"; claimId: string; position: number; holder: LaneClaim | null };

/**
 * An outside run's V19 gate was approved: may V19 report it as passed now? With the lane off, yes. With
 * it on, only when its own claim holds the lane; with no claim yet it joins the line first.
 */
export function admitExternalGate(claims: readonly LaneClaim[], settings: Pick<LaneSettings, "mode">, gateId: string): ExternalGateAdmission {
  if (settings.mode === "off") return { kind: "go", claimId: null };
  const all = laneOrder(claims);
  const mine = all.find((c) => c.source === "external_gate" && c.externalGateId === gateId);
  if (!mine) return { kind: "join" };
  if (isHolding(mine)) return { kind: "go", claimId: mine.id };
  const open = laneOrder(sameLine(all, settings.mode, mine.repositoryFullName));
  const waiting = open.filter((c) => c.state === "waiting");
  return { kind: "wait", claimId: mine.id, position: waiting.indexOf(mine) + 1, holder: open.find(isHolding) ?? null };
}

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st. */
export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

export function minutesSince(from: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - from.getTime()) / 60_000));
}

export function durationWords(minutes: number): string {
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** What a holder is doing, in a sentence: "@dana is deploying acme/api@main (12 min)". */
export function holderSentence(holder: Pick<LaneClaim, "state" | "actorLabel" | "repositoryFullName" | "ref" | "turnAt" | "startedAt" | "source" | "provider">, now: Date): string {
  const what = `${holder.repositoryFullName}${holder.ref ? `@${holder.ref}` : ""}`;
  if (holder.state === "active") return `${holder.actorLabel} is deploying ${what}${holder.startedAt ? ` (${durationWords(minutesSince(holder.startedAt, now))})` : ""}`;
  if (holder.source === "github_run") return `It is ${holder.actorLabel}'s turn to deploy ${what}; waiting for approval`;
  if (holder.source === "external_gate") return `It is ${holder.actorLabel}'s turn to deploy ${what}; V19 is telling ${externalProviderLabel(holder.provider)} it may go`;
  if (holder.source === "pipeline") return `It is ${holder.actorLabel}'s turn to deploy ${what}; waiting for their pipeline to start`;
  return `It is ${holder.actorLabel}'s turn to deploy ${what}`;
}

/** The refusal a V19 deploy gets while the lane is busy. */
export function busyMessage(environmentName: string, admission: Extract<V19Admission | PipelineAdmission, { kind: "wait" }>, now: Date, inSlot = false, pipeline = false): string {
  const lead = admission.holder ? `${holderSentence(admission.holder, now)} to ${environmentName}.` : `Others are already in line for ${environmentName}.`;
  const slot = inSlot ? " You're in your booked slot, so only rollbacks and other slot holders go before you." : "";
  const next = pipeline
    ? `Ask again to keep your place; when it's your turn, ask again within ${V19_TURN_MINUTES} minutes to take it.`
    : `V19 lets you deploy when it's your turn (you then have ${V19_TURN_MINUTES} minutes to start).`;
  return `${lead} You're ${ordinal(admission.position)} in line.${slot} ${next}`;
}

/* ── Board ─────────────────────────────────────────────────────────── */

export interface RunningDeploy {
  executionId: string;
  repositoryFullName: string;
  ref: string | null;
  actorLabel: string;
  actorUserId: string | null;
  startedAt: Date;
}

export interface LaneBoardEntry {
  claimId: string;
  state: LaneClaimState;
  source: LaneSource;
  actorLabel: string;
  repositoryFullName: string;
  ref: string | null;
  runId: string | null;
  /** external_gate only: the outside tool (azure_devops, gitlab, harness, octopus). */
  provider: string | null;
  isRollback: boolean;
  /** Place in line for waiting claims (1 = next), null for the holder. */
  position: number | null;
  /** Deploying in their own booked slot (they go ahead of everyone but rollbacks). Missing from older servers. */
  inSlot?: boolean;
  /** Waiting for a booked slot that covers it (the environment needs one). Missing from older servers. */
  slotHeld?: boolean;
  /** Minutes since they asked (waiting) or started/got their turn (holder). */
  minutes: number;
  mine: boolean;
}

export interface LaneBoardEnvironment {
  environmentId: string;
  name: string;
  slug: string;
  tier: string;
  mode: LaneMode;
  maxHoldMinutes: number;
  needsApproval: boolean;
  /** The first holder (the only one unless the lane runs one deploy per repository). */
  holder: LaneBoardEntry | null;
  /** Every holder: one per repository in "one_per_repository" mode, at most one otherwise. */
  holders: LaneBoardEntry[];
  /** Waiting entries; `position` counts within the entry's own line (its repository when per repository). */
  queue: LaneBoardEntry[];
  /** V19 deploys still running here (with the lane off, more than one is an overlap). */
  running: Array<RunningDeploy & { minutes: number }>;
  overlap: boolean;
  /** One line for the person reading: what is happening and, if they are in line, where they stand. */
  sentence: string;
}

export function boardEnvironment(input: { environmentId: string; name: string; slug: string; tier: string; settings: LaneSettings; claims: readonly LaneClaim[]; running: readonly RunningDeploy[]; viewerUserId: string | null; now: Date }): LaneBoardEnvironment {
  const { now, viewerUserId } = input;
  const mode = input.settings.mode;
  const ordered = laneOrder(input.claims);
  const holderClaims = mode === "one_per_repository" ? ordered.filter(isHolding) : ordered.filter(isHolding).slice(0, 1);
  const holderClaim = holderClaims[0] ?? null;
  const entry = (c: LaneClaim, position: number | null): LaneBoardEntry => ({
    claimId: c.id, state: c.state, source: c.source, actorLabel: c.actorLabel, repositoryFullName: c.repositoryFullName, ref: c.ref, runId: c.runId, provider: c.provider ?? null, isRollback: c.isRollback,
    position, inSlot: Boolean(c.inSlot), slotHeld: Boolean(c.slotHeld), minutes: minutesSince(position === null ? (c.startedAt ?? c.turnAt ?? c.requestedAt) : c.requestedAt, now),
    mine: Boolean(viewerUserId && c.actorUserId === viewerUserId),
  });
  const seen = new Map<string, number>();
  const queue = ordered.filter((c) => c.state === "waiting").map((c) => {
    const key = laneKey(c, mode);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return entry(c, n);
  });
  const holders = holderClaims.map((c) => entry(c, null));
  const holder = holders[0] ?? null;
  // A running V19 deploy that no holder owns is running beside it (per repository: only in the same repository).
  const running = input.running.map((r) => ({ ...r, minutes: minutesSince(r.startedAt, now) }));
  const ownedBy = new Set(holderClaims.map((c) => c.executionId).filter(Boolean));
  const unclaimed = running.filter((r) => !ownedBy.has(r.executionId));
  const keyOf = (repo: string) => laneKey({ repositoryFullName: repo }, mode);
  const runningKeys = running.map((r) => keyOf(r.repositoryFullName));
  const activeKeys = new Set(holderClaims.filter((c) => c.state === "active").map((c) => laneKey(c, mode)));
  const overlap = runningKeys.some((k, i) => runningKeys.indexOf(k) !== i) || unclaimed.some((r) => activeKeys.has(keyOf(r.repositoryFullName)));
  const name = input.name;
  let sentence: string;
  if (holderClaims.length > 1) sentence = `${holderClaims.length} repositories are deploying, one each: ${holderClaims.map((c) => `${c.actorLabel} (${c.repositoryFullName})`).join(", ")}.`;
  else if (holderClaim) sentence = `${holderSentence(holderClaim, now)}.`;
  else if (running.length === 1) sentence = `${running[0].actorLabel} is deploying ${running[0].repositoryFullName}${running[0].ref ? `@${running[0].ref}` : ""} (${durationWords(running[0].minutes)}).`;
  else if (running.length > 1) sentence = `${running.length} deploys are running at once: ${running.map((r) => r.actorLabel).join(", ")}.`;
  else sentence = `Nobody is deploying to ${name}.`;
  const mineWaiting = queue.find((q) => q.mine);
  const myTurn = holders.find((h) => h.mine && h.state === "turn" && h.source === "v19_deploy");
  if (mineWaiting) sentence += ` You're ${ordinal(mineWaiting.position ?? 1)} in line${mode === "one_per_repository" ? ` for ${mineWaiting.repositoryFullName}` : ""}.`;
  else if (myTurn) sentence = `It's your turn to deploy to ${name}. Start within ${V19_TURN_MINUTES} minutes or the next person goes.`;
  else if (queue.length) sentence += ` ${queue.length} waiting.`;
  return { environmentId: input.environmentId, name, slug: input.slug, tier: input.tier, mode, maxHoldMinutes: input.settings.maxHoldMinutes, needsApproval: input.settings.needsApproval, holder, holders, queue, running, overlap, sentence };
}

/** What the board endpoints return (cockpit and desktop). */
export interface DeployLaneBoard {
  generatedAt: string;
  environments: Array<Omit<LaneBoardEnvironment, "running"> & { running: Array<{ executionId: string; repositoryFullName: string; ref: string | null; actorLabel: string; minutes: number }> }>;
  /** Conflicts in the last 24 hours, newest first. */
  conflicts: Array<{ id: string; environmentId: string; environment: string; at: string; detail: string }>;
}

/* ── Timeline ──────────────────────────────────────────────────────── */

export interface LaneEventRow {
  id: string;
  kind: LaneEventKind;
  actorLabel: string;
  repositoryFullName: string | null;
  ref: string | null;
  runId: string | null;
  detail: string;
  at: Date;
}

export interface ExecutionRow {
  id: string;
  actorLabel: string;
  repositoryFullName: string;
  ref: string | null;
  status: string;
  conclusion: string | null;
  createdAt: Date;
  completedAt: Date | null;
  workflowUrl: string | null;
}

export interface TimelineEntry {
  id: string;
  at: string;
  who: string;
  /** What happened, as a short sentence. */
  what: string;
  repositoryFullName: string | null;
  ref: string | null;
  kind: LaneEventKind | "deploy_started" | "deploy_finished";
  tone: "neutral" | "good" | "bad" | "attention";
  link: string | null;
}

const EVENT_TONE: Record<LaneEventKind, TimelineEntry["tone"]> = {
  queued: "neutral", turn: "neutral", cleared: "good", started: "neutral", finished: "good", expired: "attention",
  released: "attention", cancelled: "neutral", conflict: "bad", setting_changed: "neutral",
};

/** One environment's "who did what, when": lane events and V19 deploys merged, newest first. */
export function buildTimeline(events: readonly LaneEventRow[], executions: readonly ExecutionRow[], limit = 100): TimelineEntry[] {
  // A V19 deploy logs "started" on the lane and also creates an execution a moment later; show it once.
  const sameDeploy = (e: LaneEventRow) => e.kind === "started" && executions.some((x) => x.repositoryFullName === e.repositoryFullName && Math.abs(x.createdAt.getTime() - e.at.getTime()) <= 120_000);
  const out: TimelineEntry[] = events.filter((e) => !sameDeploy(e)).map((e) => ({ id: `e:${e.id}`, at: e.at.toISOString(), who: e.actorLabel, what: e.detail, repositoryFullName: e.repositoryFullName, ref: e.ref, kind: e.kind, tone: EVENT_TONE[e.kind] ?? "neutral", link: null }));
  for (const x of executions) {
    const what = `${x.repositoryFullName}${x.ref ? `@${x.ref}` : ""}`;
    out.push({ id: `x:${x.id}:start`, at: x.createdAt.toISOString(), who: x.actorLabel, what: `Started a deploy of ${what}`, repositoryFullName: x.repositoryFullName, ref: x.ref, kind: "deploy_started", tone: "neutral", link: x.workflowUrl });
    if (x.status === "completed" && x.completedAt) {
      const ok = x.conclusion === "success";
      out.push({ id: `x:${x.id}:end`, at: x.completedAt.toISOString(), who: x.actorLabel, what: `Deploy of ${what} ${ok ? "succeeded" : x.conclusion ? `ended: ${x.conclusion.replace(/_/g, " ")}` : "ended"}`, repositoryFullName: x.repositoryFullName, ref: x.ref, kind: "deploy_finished", tone: ok ? "good" : "bad", link: x.workflowUrl });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id)).slice(0, limit);
}

/* ── GitHub protection rule payloads ───────────────────────────────── */

export interface ProtectionRuleRequest {
  repositoryFullName: string;
  environment: string;
  runId: string;
  callbackUrl: string;
  ref: string | null;
  sha: string | null;
  actorLogin: string | null;
}

/** Read the parts of a `deployment_protection_rule` (action "requested") webhook a lane needs. */
export function parseProtectionRuleRequest(payload: unknown): ProtectionRuleRequest | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  if (p.action !== "requested") return null;
  const environment = typeof p.environment === "string" ? p.environment.trim() : "";
  const callbackUrl = typeof p.deployment_callback_url === "string" ? p.deployment_callback_url : "";
  const repo = p.repository && typeof p.repository === "object" ? (p.repository as Record<string, unknown>).full_name : null;
  const m = /^https:\/\/api\.github\.com\/repos\/([^/]+)\/([^/]+)\/actions\/runs\/(\d+)\/deployment_protection_rule$/.exec(callbackUrl);
  if (!environment || environment.length > 255 || !m || typeof repo !== "string") return null;
  if (`${m[1]}/${m[2]}`.toLowerCase() !== repo.toLowerCase()) return null;
  const deployment = p.deployment && typeof p.deployment === "object" ? p.deployment as Record<string, unknown> : {};
  const creator = deployment.creator && typeof deployment.creator === "object" ? (deployment.creator as Record<string, unknown>).login : null;
  const sender = p.sender && typeof p.sender === "object" ? (p.sender as Record<string, unknown>).login : null;
  const login = typeof creator === "string" && creator ? creator : typeof sender === "string" && sender ? sender : null;
  const rawRef = typeof p.ref === "string" ? p.ref : typeof deployment.ref === "string" ? deployment.ref : null;
  const sha = typeof p.sha === "string" ? p.sha : typeof deployment.sha === "string" ? deployment.sha : null;
  return { repositoryFullName: repo, environment, runId: m[3], callbackUrl, ref: rawRef ? rawRef.replace(/^refs\/(heads|tags)\//, "") : null, sha, actorLogin: login };
}

/** A completed `workflow_run` webhook: which run in which repository finished, and how. */
/** Did the run this "finished" lane event is about succeed? Only from V19's own wording; unknown is no. */
export function runFinishedWell(detail: string | null | undefined): boolean {
  return typeof detail === "string" && / finished(?: in [A-Za-z ]+)?; the lane is free$/.test(detail);
}

export function parseWorkflowRunCompleted(payload: unknown): { repositoryFullName: string; runId: string; conclusion: string | null } | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  if (p.action !== "completed") return null;
  const run = p.workflow_run && typeof p.workflow_run === "object" ? p.workflow_run as Record<string, unknown> : null;
  const repo = p.repository && typeof p.repository === "object" ? (p.repository as Record<string, unknown>).full_name : null;
  if (!run || typeof repo !== "string" || typeof run.id !== "number" || !Number.isSafeInteger(run.id)) return null;
  return { repositoryFullName: repo, runId: String(run.id), conclusion: typeof run.conclusion === "string" ? run.conclusion : null };
}

/** Match a GitHub environment name to a V19 environment by slug or name, ignoring case. */
export function matchEnvironment<T extends { slug: string; name: string }>(environments: readonly T[], githubEnvironment: string): T | null {
  const key = githubEnvironment.trim().toLowerCase();
  return environments.find((e) => e.slug.toLowerCase() === key) ?? environments.find((e) => e.name.toLowerCase() === key) ?? null;
}
