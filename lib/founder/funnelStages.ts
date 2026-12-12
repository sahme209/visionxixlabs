/**
 * Customer funnel with the accounts behind every number (pure). Each workspace is placed in exactly one
 * stage, gets the number of days it has been there, what V19 is doing about it on its own (activation
 * reminders), and what the founder could do next. Workspaces appear by the end of their id only.
 */
import { medianTimeToFirstDeploy } from "@/lib/onboarding/timeToFirstDeploy";
import { CHANNEL_LABEL, type SignupChannel } from "@/lib/growth/firstTouch";
import { reminderTiming, type ActivationNudgeKind } from "@/lib/onboarding/activationNudges";
import { workspaceLabel } from "./business";
import { trendSeries, type TrendSeries } from "./trends";

const DAY = 86_400_000;
export const QUIET_AFTER_DAYS = 14;

export type FunnelStage = "no_repository" | "no_deployment" | "quiet" | "active" | "paying";
export const STAGE_ORDER: readonly FunnelStage[] = ["no_repository", "no_deployment", "quiet", "active", "paying"];
export const STAGE_LABEL: Record<FunnelStage, string> = {
  no_repository: "Set up, no repository",
  no_deployment: "Repository, no deployment",
  quiet: "Deployed, gone quiet",
  active: "Active, not paying",
  paying: "Paying",
};
/** What moves a workspace out of each stage. */
export const STAGE_NEXT: Record<FunnelStage, string> = {
  no_repository: "Get a repository connected.",
  no_deployment: "Get the first governed deployment run.",
  quiet: "Find out why they stopped; offer help with the next release.",
  active: "Best upgrade prospects: show them what a paid plan adds.",
  paying: "Keep them healthy; ask for a reference or a case study.",
};

export interface WorkspaceFacts {
  organizationId: string;
  createdAt: string;
  firstRepoAt: string | null;
  firstDeployAt: string | null;
  lastActiveAt: string | null;
  paying: boolean;
  firstPaidAt: string | null;
  channel: SignupChannel | null;
  nudges: Array<{ kind: ActivationNudgeKind; at: string }>;
}

export type AutoState = "reminded" | "due" | "scheduled" | "past" | "none";
export interface FunnelAccount {
  organizationId: string;
  label: string;
  stage: FunnelStage;
  since: string;
  daysInStage: number;
  lastActiveAt: string | null;
  channel: SignupChannel | null;
  channelLabel: string;
  auto: { state: AutoState; at: string | null; text: string };
}
export interface StageSummary { stage: FunnelStage; label: string; count: number; medianDays: number | null; next: string }
export interface FunnelReport {
  total: number;
  stages: StageSummary[];
  /** Cumulative conversion: of the workspaces that reached a step, the share that reached the next. */
  steps: Array<{ from: string; to: string; reached: number; converted: number; pct: number | null }>;
  /** The step with the lowest conversion among steps at least 5 workspaces reached; null when none qualify. */
  biggestLeak: { from: string; to: string; reached: number; converted: number; pct: number } | null;
  reminders: { sent30: number; advanced: number; due: number; past: number };
  channels: Array<{ channel: SignupChannel; label: string; count: number }>;
  /** Workspaces whose owner has no recorded sign-up channel (not measured, or declined measurement). */
  unrecordedChannel: number;
  accounts: FunnelAccount[];
  /** Median time from sign-up to the first deployment, over the workspaces that deployed; null with none. */
  timeToFirstDeploy: { ms: number; workspaces: number } | null;
}

const days = (from: string, now: Date) => Math.max(0, Math.floor((now.getTime() - Date.parse(from)) / DAY));
const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);

export function stageOf(f: WorkspaceFacts, now: Date): { stage: FunnelStage; since: string } {
  if (f.paying) return { stage: "paying", since: f.firstPaidAt ?? f.firstDeployAt ?? f.createdAt };
  if (!f.firstRepoAt) return { stage: "no_repository", since: f.createdAt };
  if (!f.firstDeployAt) return { stage: "no_deployment", since: f.firstRepoAt };
  const last = f.lastActiveAt ?? f.firstDeployAt;
  if (days(last, now) > QUIET_AFTER_DAYS) return { stage: "quiet", since: last };
  return { stage: "active", since: f.firstDeployAt };
}

function autoFor(f: WorkspaceFacts, stage: FunnelStage, since: string, now: Date, remindersOn: boolean): FunnelAccount["auto"] {
  if (stage !== "no_repository" && stage !== "no_deployment") return { state: "none", at: null, text: stage === "quiet" ? "No automatic email for quiet accounts; a personal note works best." : "Nothing automatic needed." };
  const sent = f.nudges.filter((n) => n.kind === stage).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  if (sent) return { state: "reminded", at: sent.at, text: "V19 emailed the owners a reminder." };
  if (!remindersOn) return { state: "none", at: null, text: "Automatic reminders are switched off." };
  const timing = reminderTiming(stage, new Date(since), now);
  if (timing === "due") return { state: "due", at: null, text: "V19 emails the owners on its next daily run." };
  if (timing === "too_early") return { state: "scheduled", at: null, text: `V19 emails the owners on day ${stage === "no_repository" ? 3 : 4} if nothing changes.` };
  return { state: "past", at: null, text: "Past the automatic reminder window; worth a personal note." };
}

export interface FunnelFilter { stage?: FunnelStage | null; channel?: SignupChannel | "none" | null }

export function funnelReport(facts: readonly WorkspaceFacts[], now: Date, opts: { remindersOn?: boolean; filter?: FunnelFilter; limit?: number } = {}): FunnelReport {
  const remindersOn = opts.remindersOn ?? true;
  const placed = facts.map((f) => ({ f, ...stageOf(f, now) }));
  const count = (s: FunnelStage) => placed.filter((p) => p.stage === s).length;
  const stages: StageSummary[] = STAGE_ORDER.map((s) => ({ stage: s, label: STAGE_LABEL[s], count: count(s), medianDays: median(placed.filter((p) => p.stage === s).map((p) => days(p.since, now))), next: STAGE_NEXT[s] }));

  const repo = facts.filter((f) => f.firstRepoAt || f.firstDeployAt || f.paying).length;
  const deployed = facts.filter((f) => f.firstDeployAt || f.paying).length;
  const active = placed.filter((p) => p.stage === "active" || p.stage === "paying").length;
  const paying = count("paying");
  const raw = [
    { from: "Workspace", to: "Connected a repository", reached: facts.length, converted: repo },
    { from: "Connected a repository", to: "Ran a deployment", reached: repo, converted: deployed },
    { from: "Ran a deployment", to: "Still active or paying", reached: deployed, converted: active },
    { from: "Still active or paying", to: "Paying", reached: active, converted: paying },
  ];
  const steps = raw.map((s) => ({ ...s, pct: pct(s.converted, s.reached) }));
  const leaks = steps.filter((s): s is typeof s & { pct: number } => s.reached >= 5 && s.pct !== null).sort((a, b) => a.pct - b.pct || b.reached - a.reached);

  const d30 = now.getTime() - 30 * DAY;
  let sent30 = 0, advanced = 0;
  for (const p of placed) for (const n of p.f.nudges) {
    // Only the two funnel-stage reminders count here; the approver reminder follows a deployment and moves no stage.
    if (Date.parse(n.at) < d30 || n.kind === "no_approver") continue;
    sent30 += 1;
    if (STAGE_ORDER.indexOf(p.stage) > STAGE_ORDER.indexOf(n.kind)) advanced += 1;
  }

  const accountsAll: FunnelAccount[] = placed.map(({ f, stage, since }) => ({
    organizationId: f.organizationId, label: workspaceLabel(f.organizationId), stage, since, daysInStage: days(since, now),
    lastActiveAt: f.lastActiveAt, channel: f.channel, channelLabel: f.channel ? CHANNEL_LABEL[f.channel] : "Not recorded",
    auto: autoFor(f, stage, since, now, remindersOn),
  }));
  const due = accountsAll.filter((a) => a.auto.state === "due").length;
  const past = accountsAll.filter((a) => a.auto.state === "past").length;

  const byChannel = new Map<SignupChannel, number>();
  for (const f of facts) if (f.channel) byChannel.set(f.channel, (byChannel.get(f.channel) ?? 0) + 1);

  const filter = opts.filter ?? {};
  const accounts = accountsAll
    .filter((a) => !filter.stage || a.stage === filter.stage)
    .filter((a) => !filter.channel || (filter.channel === "none" ? a.channel === null : a.channel === filter.channel))
    // Longest-stuck first within the funnel order, so the most urgent accounts lead.
    .sort((a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage) || b.daysInStage - a.daysInStage || a.organizationId.localeCompare(b.organizationId))
    .slice(0, opts.limit ?? 500);

  return {
    total: facts.length, stages, steps, biggestLeak: leaks[0] ?? null,
    reminders: { sent30, advanced, due, past },
    unrecordedChannel: facts.filter((f) => !f.channel).length,
    channels: [...byChannel.entries()].map(([channel, n]) => ({ channel, label: CHANNEL_LABEL[channel], count: n })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    accounts,
    timeToFirstDeploy: medianTimeToFirstDeploy(facts.map((f) => ({ signedUpAt: f.createdAt, firstDeployAt: f.firstDeployAt }))),
  };
}

export function parseStage(v: unknown): FunnelStage | null {
  return typeof v === "string" && (STAGE_ORDER as readonly string[]).includes(v) ? (v as FunnelStage) : null;
}

/** Weekly new workspaces, first deployments and new paying workspaces, each with a forecast. */
export function workspaceTrends(facts: readonly WorkspaceFacts[], now: Date): TrendSeries[] {
  return [
    trendSeries("workspaces", "New workspaces", facts.map((f) => f.createdAt), now),
    trendSeries("deployments", "First deployments", facts.map((f) => f.firstDeployAt), now),
    trendSeries("paying", "New paying workspaces", facts.map((f) => f.firstPaidAt), now),
  ];
}
