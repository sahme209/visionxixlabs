/**
 * V19 Watch verification in the release evidence pack (pure). Each metric or log comparison V19 Watch made for a
 * deployment of this commit (or for its V19 Hosting canary) is kept as evidence: which check, what was queried,
 * the two windows it compared, both values, the change and the verdict. Beside them, what Watch did about a
 * failing release (notified, started a rollback, waited for approval, refused). Together they answer an auditor's
 * question "why did this release stay live, or why was it rolled back?" from the record itself.
 *
 * Rules: a comparison is reported as it was made, never re-judged; "not known" stays not known and is listed as a
 * gap, never shown as a pass; rows from before the query and windows were kept say so instead of guessing them.
 */
import { METRIC_PROVIDER_LABEL, METRIC_VERDICT_LABEL, type MetricProvider, type MetricVerdict } from "@/lib/watch/metricVerification";

export interface PackWindow { from: string; to: string }
export interface PackMetricComparison {
  at: string;
  /** The deployment of this commit the comparison judged (release), or null for a canary. */
  deployment: string | null;
  /** The V19 Hosting canary rollout the comparison judged, or null for a release. */
  canaryRollout: string | null;
  subject: "release" | "canary";
  environment: string; service: string; check: string;
  /** Provider, query and direction as they were at the time; null on comparisons made before they were kept. */
  provider: string | null; query: string | null; direction: string | null;
  currentWindow: PackWindow | null; baselineWindow: PackWindow | null;
  current: number | null; baseline: number | null; changePercent: number | null;
  verdict: MetricVerdict; reason: string;
}
export type WatchActionOutcome = "notified" | "rollback_started" | "rollback_waiting_approval" | "rollback_refused" | "no_earlier_release" | "actor_unavailable";
export interface PackWatchAction {
  at: string; deployment: string; environment: string; service: string;
  action: "notify" | "rollback"; outcome: WatchActionOutcome | string;
  /** The rollback deployment Watch started, when it started one. */
  rollbackDeployment: string | null;
  detail: string | null;
}
export interface WatchVerification {
  comparisons: PackMetricComparison[];
  actions: PackWatchAction[];
  /** False when V19 could not read the comparisons when the pack was made; then nothing above means "none". */
  readable: boolean;
}

export const MAX_PACK_COMPARISONS = 500;

const OUTCOME_TEXT: Record<WatchActionOutcome, string> = {
  notified: "Watch notified the team (the service is set to notify, not roll back)",
  rollback_started: "Watch started a rollback",
  rollback_waiting_approval: "Watch asked for a rollback, which waited for approval",
  rollback_refused: "Watch asked for a rollback, which was refused",
  no_earlier_release: "Watch would have rolled back, but there was no earlier release to go back to",
  actor_unavailable: "Watch would have rolled back, but the person it acts as could no longer deploy",
};

export function watchActionText(a: Pick<PackWatchAction, "outcome" | "rollbackDeployment">): string {
  const text = OUTCOME_TEXT[a.outcome as WatchActionOutcome] ?? `Watch recorded ${a.outcome}`;
  return a.rollbackDeployment ? `${text} (deployment ${a.rollbackDeployment})` : text;
}

const hhmm = (iso: string) => (/T(\d\d:\d\d)/.exec(iso)?.[1] ?? iso);
const day = (iso: string) => iso.slice(0, 10);
/** "10:05–10:35 UTC" when both ends are the same day, else full timestamps. */
export function windowText(w: PackWindow): string {
  return day(w.from) === day(w.to) ? `${day(w.from)} ${hhmm(w.from)}–${hhmm(w.to)} UTC` : `${w.from} to ${w.to}`;
}

/** One line for a comparison, the same wherever the pack lists it. */
export function metricComparisonLine(c: PackMetricComparison): string {
  const where = c.subject === "canary" ? `the canary in ${c.environment}` : `the release in ${c.environment}`;
  const source = c.provider ? ` (${METRIC_PROVIDER_LABEL[c.provider as MetricProvider] ?? c.provider})` : "";
  const windows = c.currentWindow && c.baselineWindow
    ? ` Compared ${windowText(c.currentWindow)} with ${windowText(c.baselineWindow)}.`
    : " The windows compared were not kept for this comparison (made before V19 kept them).";
  return `V19 Watch, ${c.service}, ${c.check}${source} for ${where}: ${METRIC_VERDICT_LABEL[c.verdict] ?? c.verdict}. ${c.reason}${windows}`;
}

const keyOf = (c: Pick<PackMetricComparison, "service" | "check" | "deployment" | "canaryRollout">) => `${c.service}\u0000${c.check}\u0000${c.deployment ?? ""}\u0000${c.canaryRollout ?? ""}`;

/**
 * Comparisons worth a timeline entry: the first for each check and subject, then each change of verdict. A check
 * runs every five minutes, so listing every comparison would bury the rest of the release; all of them stay in
 * `watchVerification.comparisons` and metric-checks.csv.
 */
export function comparisonsForTimeline(comparisons: readonly PackMetricComparison[]): PackMetricComparison[] {
  const last = new Map<string, MetricVerdict>();
  const out: PackMetricComparison[] = [];
  for (const c of [...comparisons].sort((a, b) => a.at.localeCompare(b.at))) {
    const k = keyOf(c);
    if (last.get(k) !== c.verdict) out.push(c);
    last.set(k, c.verdict);
  }
  return out;
}

/** The newest comparison for each check and subject. */
export function latestComparisons(comparisons: readonly PackMetricComparison[]): PackMetricComparison[] {
  const latest = new Map<string, PackMetricComparison>();
  for (const c of comparisons) {
    const prev = latest.get(keyOf(c));
    if (!prev || c.at > prev.at) latest.set(keyOf(c), c);
  }
  return [...latest.values()].sort((a, b) => `${a.environment}\u0000${a.service}\u0000${a.check}`.localeCompare(`${b.environment}\u0000${b.service}\u0000${b.check}`));
}

/**
 * Gaps from Watch verification. A release's latest comparison that could not be read did not verify the release
 * on that metric; one that was much worse is listed with what Watch did about it. Canaries are left out: their
 * outcome is the rollout itself, recorded with the deployment.
 */
export function watchVerificationGaps(v: WatchVerification): string[] {
  if (!v.readable) return ["V19 Watch metric and log comparisons could not be read when this pack was made, so this pack does not say whether any were made."];
  const gaps: string[] = [];
  const latest = latestComparisons(v.comparisons).filter((c) => c.subject === "release");
  for (const c of latest) {
    if (c.verdict === "unknown") gaps.push(`V19 Watch could not judge ${c.check} (${c.service}) for the release in ${c.environment} at its last comparison, so that check did not verify this release: ${c.reason}`);
    if (c.verdict === "failing") {
      const action = v.actions.find((a) => a.deployment === c.deployment && a.service === c.service);
      gaps.push(`${c.check} (${c.service}) was much worse after the release in ${c.environment} at its last comparison. ${action ? `${watchActionText(action)}.` : "No Watch action is recorded for it."}`);
    }
  }
  return gaps;
}

/** One line for the summary and VERIFY.md. */
export function watchVerificationLine(v: WatchVerification): string {
  if (!v.readable) return "could not be read when this pack was made";
  if (!v.comparisons.length) return "none recorded for this commit";
  const latest = latestComparisons(v.comparisons);
  const count = (verdict: MetricVerdict) => latest.filter((c) => c.verdict === verdict).length;
  const parts = (["pass", "degraded", "failing", "unknown"] as const).filter((x) => count(x) > 0).map((x) => `${count(x)} ${METRIC_VERDICT_LABEL[x].toLowerCase()}`);
  const actions = v.actions.length ? `; ${v.actions.length} Watch action${v.actions.length === 1 ? "" : "s"}` : "";
  return `${v.comparisons.length} comparison${v.comparisons.length === 1 ? "" : "s"} by ${latest.length} check${latest.length === 1 ? "" : "s"} (latest: ${parts.join(", ")})${actions}`;
}

/** Sorted, capped copy for the pack (oldest first; the newest are kept when over the cap). */
export function normalizeWatchVerification(v: WatchVerification): WatchVerification {
  const comparisons = [...v.comparisons].sort((a, b) => `${a.at}\u0000${keyOf(a)}`.localeCompare(`${b.at}\u0000${keyOf(b)}`)).slice(-MAX_PACK_COMPARISONS);
  const actions = [...v.actions].sort((a, b) => `${a.at}\u0000${a.service}`.localeCompare(`${b.at}\u0000${b.service}`));
  return { comparisons, actions, readable: v.readable };
}
