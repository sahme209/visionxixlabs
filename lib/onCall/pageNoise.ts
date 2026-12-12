/**
 * Alert-noise report for V19 On-call (pure). Groups the last N days of pages by where their incident came from
 * (the production guard, a failed deployment, or a person) and says, for each, how many were answered, how many
 * closed on their own before anyone answered, how many escalated, and how long answers took. A source is "noisy"
 * when most of its decided pages closed unanswered: the signal cleared on its own, so either the threshold is too
 * tight or nobody is really on call. Pages that repeat the same incident title are listed as flapping candidates.
 * It reports what happened; it never changes a policy or mutes anything.
 */

export const NOISE_SOURCES = ["production_guard", "failed_deployment", "v19_batch", "v19_hosting", "v19_watch", "batch_scheduler", "reported"] as const;
export type NoiseSource = (typeof NOISE_SOURCES)[number];

export const NOISE_SOURCE_LABELS: Record<NoiseSource, string> = {
  production_guard: "Production guard",
  failed_deployment: "Failed deployments",
  v19_batch: "V19 Batch",
  v19_hosting: "V19 Hosting",
  v19_watch: "V19 Watch",
  batch_scheduler: "Other batch schedulers",
  reported: "Reported by a person",
};

/** Where an incident came from, read from its id (guard, failed-deploy and V19 Batch incidents have fixed prefixes). */
export function incidentSource(incidentId: string): NoiseSource {
  if (incidentId.startsWith("grdinc_")) return "production_guard";
  if (incidentId.startsWith("depinc_")) return "failed_deployment";
  if (incidentId.startsWith("btinc_")) return "v19_batch";
  if (incidentId.startsWith("hsinc_")) return "v19_hosting";
  if (incidentId.startsWith("wtinc_")) return "v19_watch";
  if (incidentId.startsWith("schinc_")) return "batch_scheduler";
  return "reported";
}

export interface NoisePageInput { incidentId: string; status: string; stepIndex: number; triggeredAt: Date; acknowledgedAt: Date | null; title: string | null }

export interface NoiseCounts { pages: number; answered: number; closedUnanswered: number; open: number; escalated: number; medianMinutesToAnswer: number | null }
export interface NoiseRepeat { title: string; source: NoiseSource; pages: number; answered: number }
/** One suggested next look for a source, with where in the cockpit to make it. Never applied by V19. */
export interface NoiseAdvice { text: string; href: string }
export interface NoiseSourceRow extends NoiseCounts { source: NoiseSource; label: string; noisy: boolean; advice: NoiseAdvice[] }
export interface NoiseReport { days: number; total: NoiseCounts; sources: NoiseSourceRow[]; repeats: NoiseRepeat[]; line: string }

/** At least this many decided pages (answered or closed unanswered) before a source can be called noisy. */
const MIN_DECIDED = 4;
/** The same title paged this many times in the window is listed as repeating. */
const REPEAT_AT = 3;

function counts(pages: readonly NoisePageInput[]): NoiseCounts {
  const answered = pages.filter((p) => p.acknowledgedAt);
  const minutes = answered.map((p) => Math.max(0, (p.acknowledgedAt!.getTime() - p.triggeredAt.getTime()) / 60_000)).sort((a, b) => a - b);
  const mid = minutes.length ? (minutes.length % 2 ? minutes[(minutes.length - 1) / 2]! : (minutes[minutes.length / 2 - 1]! + minutes[minutes.length / 2]!) / 2) : null;
  return {
    pages: pages.length,
    answered: answered.length,
    closedUnanswered: pages.filter((p) => !p.acknowledgedAt && p.status === "resolved").length,
    open: pages.filter((p) => !p.acknowledgedAt && p.status !== "resolved").length,
    escalated: pages.filter((p) => p.stepIndex > 0).length,
    medianMinutesToAnswer: mid === null ? null : Math.round(mid),
  };
}

export function isNoisy(c: NoiseCounts): boolean {
  const decided = c.answered + c.closedUnanswered;
  return decided >= MIN_DECIDED && c.closedUnanswered / decided >= 0.5;
}

export function pageNoiseReport(pages: readonly NoisePageInput[], days: number): NoiseReport {
  const total = counts(pages);
  const byTitle = new Map<string, NoisePageInput[]>();
  for (const p of pages) {
    if (!p.title) continue;
    const key = `${incidentSource(p.incidentId)}\u0000${p.title.trim()}`;
    (byTitle.get(key) ?? byTitle.set(key, []).get(key)!).push(p);
  }
  const repeats = [...byTitle.entries()]
    .filter(([, ps]) => ps.length >= REPEAT_AT)
    .map(([key, ps]) => ({ title: key.split("\u0000")[1]!.slice(0, 200), source: incidentSource(ps[0]!.incidentId), pages: ps.length, answered: ps.filter((p) => p.acknowledgedAt).length }))
    .sort((a, b) => b.pages - a.pages || a.title.localeCompare(b.title))
    .slice(0, 5);
  const sources = NOISE_SOURCES.map((source) => {
    const sourcePages = pages.filter((p) => incidentSource(p.incidentId) === source);
    const c = counts(sourcePages);
    const noisy = isNoisy(c);
    return { source, label: NOISE_SOURCE_LABELS[source], ...c, noisy, advice: noiseAdvice(source, c, noisy, sourcePages) };
  }).filter((s) => s.pages > 0);
  return { days, total, sources, repeats, line: noiseLine(total, sources, days) };
}

function noiseLine(total: NoiseCounts, sources: readonly NoiseSourceRow[], days: number): string {
  if (!total.pages) return `Nobody was paged in the last ${days} days.`;
  const head = `${total.pages} ${total.pages === 1 ? "page" : "pages"} in the last ${days} days, ${total.answered} answered`;
  const tail = total.closedUnanswered ? `, ${total.closedUnanswered} closed on ${total.closedUnanswered === 1 ? "its" : "their"} own before anyone answered` : "";
  const noisy = sources.filter((s) => s.noisy).map((s) => (s.label.startsWith("V19") ? s.label : s.label.toLowerCase()));
  const verdict = noisy.length
    ? ` Most pages from ${noisy.join(" and ")} were not answered: check who is on call, or whether those alerts are worth waking someone for.`
    : "";
  return `${head}${tail}.${verdict}`;
}

const ON_CALL = "/control/on-call";
const WATCH = "/control/watch";
const BATCH = "/control/batch";
const SCHEDULERS = "/control/airflow";
/** Pages before the escalation and answer-time signals are trusted. */
const MIN_FOR_ADVICE = 4;
/** A median answer slower than this many minutes is worth a look. */
const SLOW_ANSWER_MINUTES = 30;

/**
 * At most two suggested next looks for one source, most specific first. Built only from what the pages show
 * (closed unanswered, escalations, answer time, and the guard's own incident titles); each says where to look and
 * leaves the decision to a person. V19 never changes a policy or mutes an alert from these.
 */
export function noiseAdvice(source: NoiseSource, c: NoiseCounts, noisy: boolean, pages: readonly NoisePageInput[]): NoiseAdvice[] {
  const advice: NoiseAdvice[] = [];
  if (noisy) {
    const unanswered = pages.filter((p) => !p.acknowledgedAt && p.status === "resolved");
    const titled = (needle: string) => unanswered.filter((p) => p.title?.includes(needle)).length;
    if (source === "production_guard") {
      const slow = titled("is slowly spending");
      const watch = titled("is failing V19 Watch");
      if (slow && slow >= watch) {
        advice.push({ text: `${slow} slow error-budget ${slow === 1 ? "burn" : "burns"} paged and cleared before anyone answered. If nobody acts on slow burns, take medium out of the severities your production escalation policy pages for.`, href: `${ON_CALL}?tab=escalation` });
      } else if (watch) {
        advice.push({ text: `${watch} failing Watch ${watch === 1 ? "check" : "checks"} recovered before anyone answered. A check that fails for a moment and comes back is worth a look under Watch: a longer timeout or a steadier address may stop the flapping.`, href: WATCH });
      } else {
        advice.push({ text: "Production guard pages cleared on their own before anyone answered. Look under Watch for checks or error budgets that come and go.", href: WATCH });
      }
    } else if (source === "failed_deployment") {
      advice.push({ text: "Failed deployments closed before anyone answered, so someone likely fixed or re-ran them first. If the person deploying always handles their own failures, these may not need to page whoever is on call.", href: `${ON_CALL}?tab=escalation` });
    } else if (source === "v19_batch") {
      advice.push({ text: "Failed or late batch runs recovered before anyone answered, usually because a later run succeeded. If a flow often fails once and then passes, look at it under Batch flows before it keeps paging.", href: BATCH });
    } else if (source === "v19_hosting") {
      advice.push({ text: "V19 Hosting alerts cleared before anyone answered. If an app often dips and recovers, loosen its alert rules or watch fewer environments under the app's Alerts settings.", href: "/control/hosting" });
    } else if (source === "v19_watch") {
      advice.push({ text: "Failing releases Watch flagged recovered before anyone answered. A check that fails for a moment after a release is worth a look under Watch: a longer window or a steadier address may stop it.", href: WATCH });
    } else if (source === "batch_scheduler") {
      advice.push({ text: "Failed jobs on a connected scheduler recovered before anyone answered, usually because the next run succeeded. If a job often fails once and then passes, fix it in the scheduler, or reconnect that scheduler in the desktop app without paging.", href: SCHEDULERS });
    } else {
      advice.push({ text: "Incidents people reported closed before the person on call answered. Check that someone is actually on call at those hours under Schedules.", href: `${ON_CALL}?tab=schedules` });
    }
  }
  if (c.pages >= MIN_FOR_ADVICE && c.escalated / c.pages >= 0.5) {
    advice.push({ text: `${c.escalated} of ${c.pages} pages went past the first step before anyone answered. Check who the first step pages and how long it waits under Escalation.`, href: `${ON_CALL}?tab=escalation` });
  } else if (c.answered >= MIN_FOR_ADVICE - 1 && c.medianMinutesToAnswer !== null && c.medianMinutesToAnswer >= SLOW_ANSWER_MINUTES) {
    advice.push({ text: `Answers took a median of ${c.medianMinutesToAnswer} minutes. If that is too slow, shorten the first step's wait or add a second person to it under Escalation.`, href: `${ON_CALL}?tab=escalation` });
  }
  return advice.slice(0, 2);
}
