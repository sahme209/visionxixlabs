/**
 * Production guard round 4: production signals reach a person.
 *
 * On an environment with the guard on, a failing V19 Watch service, a fast error-budget burn and a slow burn each
 * open one incident, so V19 On-call pages whoever is on call through the workspace's escalation policy. The incident
 * resolves itself when the signal clears, which also closes the page. Pure: no I/O.
 *
 * Incident ids: `grdinc_<kind letter w|f|s><8 hex of the environment><15 hex of environment|kind|subject><8 hex minute>`. The first 31
 * characters (the key) name the signal, so an open incident is found again by its key; the minute makes each new
 * episode its own incident.
 * A read that failed is "unknown" and never resolves anything: a blip in the facts must not close a real page.
 */
import { createHash } from "node:crypto";

export type GuardPageKind = "watch_failing" | "fast_burn" | "slow_burn";
export const GUARD_INCIDENT_PREFIX = "grdinc_";
const KEY_LENGTH = GUARD_INCIDENT_PREFIX.length + 24;

export interface GuardPageSignal {
  key: string;
  kind: GuardPageKind;
  subject: string;
  severity: "high" | "medium";
  title: string;
  summary: string;
  /** The deployment run the signal is about, when known (the incident links to it). */
  executionId: string | null;
}

export interface GuardPageFacts {
  environmentId: string;
  environmentName: string;
  /** Watch services on the environment; null when the read failed. */
  watch: Array<{ service: string; verdict: string; reasons: string[]; executionId: string | null }> | null;
  /** Burning services; "none" when no error budget is set; null when the read failed. */
  burn: { fast: string[]; slow: string[] } | "none" | null;
  /** The latest successful deploy to the environment, linked when a burn has no run of its own. */
  lastExecutionId: string | null;
}

const KIND_LETTER: Record<GuardPageKind, string> = { watch_failing: "w", fast_burn: "f", slow_burn: "s" };

export function guardIncidentKey(environmentId: string, kind: GuardPageKind, subject: string): string {
  return GUARD_INCIDENT_PREFIX + KIND_LETTER[kind] + environmentTag(environmentId) + sha(`${environmentId}|${kind}|${subject}`).slice(0, 15);
}

const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const environmentTag = (environmentId: string) => sha(`env|${environmentId}`).slice(0, 8);

/** Whether an incident id is one the guard opened for this environment. */
export function guardIncidentIsFor(id: string, environmentId: string): boolean {
  return isGuardIncidentId(id) && id.slice(GUARD_INCIDENT_PREFIX.length + 1, GUARD_INCIDENT_PREFIX.length + 9) === environmentTag(environmentId);
}

/** The kind an incident id was opened for, or null for an id that isn't the guard's. */
export function guardIncidentKind(id: string): GuardPageKind | null {
  if (!isGuardIncidentId(id)) return null;
  const letter = id.charAt(GUARD_INCIDENT_PREFIX.length);
  return (Object.keys(KIND_LETTER) as GuardPageKind[]).find((k) => KIND_LETTER[k] === letter) ?? null;
}

export function guardIncidentId(key: string, now: Date): string {
  return key + Math.floor(now.getTime() / 60_000).toString(16).padStart(8, "0").slice(-8);
}

export const isGuardIncidentId = (id: string) => id.startsWith(GUARD_INCIDENT_PREFIX);
export const guardIncidentKeyOf = (id: string) => id.slice(0, KEY_LENGTH);

/** The signals that should each have an open incident right now. */
export function guardPageSignals(f: GuardPageFacts): GuardPageSignal[] {
  const out: GuardPageSignal[] = [];
  for (const w of f.watch ?? []) {
    if (w.verdict !== "failing") continue;
    const why = w.reasons[0] ? ` ${w.reasons[0].replace(/\.?$/, ".")}` : "";
    out.push({
      key: guardIncidentKey(f.environmentId, "watch_failing", w.service), kind: "watch_failing", subject: w.service, severity: "high",
      title: `${w.service} is failing V19 Watch on ${f.environmentName}`.slice(0, 200),
      summary: `V19 Watch says ${w.service} is failing on ${f.environmentName}.${why} Roll back or fix forward. This incident closes itself when Watch is healthy again.`.slice(0, 600),
      executionId: w.executionId,
    });
  }
  if (f.burn && f.burn !== "none") {
    const fast = new Set(f.burn.fast);
    for (const s of f.burn.fast) {
      out.push({
        key: guardIncidentKey(f.environmentId, "fast_burn", s), kind: "fast_burn", subject: s, severity: "high",
        title: `${s} is spending the ${f.environmentName} error budget 14.4x too fast`.slice(0, 200),
        summary: `${s} has spent at least 2% of its 30-day error budget on ${f.environmentName} in the last hour, and is still spending it now. At this rate the budget is gone in about two days. This incident closes itself when the burn stops.`.slice(0, 600),
        executionId: f.lastExecutionId,
      });
    }
    // A service that is already burning fast pages once, not twice.
    for (const s of f.burn.slow) {
      if (fast.has(s)) continue;
      out.push({
        key: guardIncidentKey(f.environmentId, "slow_burn", s), kind: "slow_burn", subject: s, severity: "medium",
        title: `${s} is slowly spending the ${f.environmentName} error budget`.slice(0, 200),
        summary: `${s} has spent at least 5% of its 30-day error budget on ${f.environmentName} over the last 6 hours, and the last hour is no better. At this rate the budget is gone in about five days. This incident closes itself when the burn stops.`.slice(0, 600),
        executionId: f.lastExecutionId,
      });
    }
  }
  return out;
}

export interface GuardPagePlan { open: GuardPageSignal[]; resolve: string[] }

/**
 * What to open and what to resolve, given the incidents V19 already has open (or mitigated) on this environment.
 * `closedByPersonIds` are this environment's guard incidents a person resolved or marked won't fix recently: while
 * their signal is still on, V19 doesn't open the same one again behind their back.
 */
export function planGuardPages(f: GuardPageFacts, openIncidentIds: string[], closedByPersonIds: string[] = []): GuardPagePlan {
  const signals = guardPageSignals(f);
  const openKeys = new Set([...openIncidentIds, ...closedByPersonIds].map(guardIncidentKeyOf));
  const known = new Set<GuardPageKind>([...(f.watch ? ["watch_failing" as const] : []), ...(f.burn ? ["fast_burn" as const, "slow_burn" as const] : [])]);
  const wanted = new Set(signals.map((s) => s.key));
  return {
    open: signals.filter((s) => !openKeys.has(s.key)),
    // Resolve only what the facts can speak for: a failed read of Watch never closes a Watch incident.
    resolve: openIncidentIds.filter((id) => {
      const kind = guardIncidentKind(id);
      return !!kind && known.has(kind) && !wanted.has(guardIncidentKeyOf(id));
    }),
  };
}

export interface PageNoise { pages: number; acknowledged: number; closedUnanswered: number; open: number }

/**
 * One line on how the guard's pages were handled. A page that closed itself before anyone answered is noise if it
 * happens often: the signal cleared on its own, so either the threshold is too tight or nobody is really on call.
 */
export function pageNoiseLine(n: PageNoise, days: number): string {
  if (n.pages === 0) return `No pages from the production guard in the last ${days} days.`;
  const parts = [`${n.pages} ${n.pages === 1 ? "page" : "pages"} from the production guard in the last ${days} days`];
  parts.push(`${n.acknowledged} answered`);
  if (n.closedUnanswered) parts.push(`${n.closedUnanswered} closed on ${n.closedUnanswered === 1 ? "its" : "their"} own before anyone answered`);
  if (n.open) parts.push(`${n.open} still open`);
  const line = parts.join(", ") + ".";
  const answered = n.acknowledged + n.closedUnanswered;
  return answered >= 4 && n.closedUnanswered / answered >= 0.5
    ? `${line} Most pages were not answered: check who is on call, or whether these alerts are worth waking someone for.`
    : line;
}
