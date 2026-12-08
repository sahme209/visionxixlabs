/**
 * Alert-noise report for V19 On-call (pure). Groups the last N days of pages by where their incident came from
 * (the production guard, a failed deployment, or a person) and says, for each, how many were answered, how many
 * closed on their own before anyone answered, how many escalated, and how long answers took. A source is "noisy"
 * when most of its decided pages closed unanswered: the signal cleared on its own, so either the threshold is too
 * tight or nobody is really on call. Pages that repeat the same incident title are listed as flapping candidates.
 * It reports what happened; it never changes a policy or mutes anything.
 */

export const NOISE_SOURCES = ["production_guard", "failed_deployment", "reported"] as const;
export type NoiseSource = (typeof NOISE_SOURCES)[number];

export const NOISE_SOURCE_LABELS: Record<NoiseSource, string> = {
  production_guard: "Production guard",
  failed_deployment: "Failed deployments",
  reported: "Reported by a person",
};

/** Where an incident came from, read from its id (guard and failed-deploy incidents have fixed prefixes). */
export function incidentSource(incidentId: string): NoiseSource {
  if (incidentId.startsWith("grdinc_")) return "production_guard";
  if (incidentId.startsWith("depinc_")) return "failed_deployment";
  return "reported";
}

export interface NoisePageInput { incidentId: string; status: string; stepIndex: number; triggeredAt: Date; acknowledgedAt: Date | null; title: string | null }

export interface NoiseCounts { pages: number; answered: number; closedUnanswered: number; open: number; escalated: number; medianMinutesToAnswer: number | null }
export interface NoiseSourceRow extends NoiseCounts { source: NoiseSource; label: string; noisy: boolean }
export interface NoiseRepeat { title: string; source: NoiseSource; pages: number; answered: number }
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
  const sources = NOISE_SOURCES.map((source) => {
    const c = counts(pages.filter((p) => incidentSource(p.incidentId) === source));
    return { source, label: NOISE_SOURCE_LABELS[source], ...c, noisy: isNoisy(c) };
  }).filter((s) => s.pages > 0);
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
  return { days, total, sources, repeats, line: noiseLine(total, sources, days) };
}

function noiseLine(total: NoiseCounts, sources: readonly NoiseSourceRow[], days: number): string {
  if (!total.pages) return `Nobody was paged in the last ${days} days.`;
  const head = `${total.pages} ${total.pages === 1 ? "page" : "pages"} in the last ${days} days, ${total.answered} answered`;
  const tail = total.closedUnanswered ? `, ${total.closedUnanswered} closed on ${total.closedUnanswered === 1 ? "its" : "their"} own before anyone answered` : "";
  const noisy = sources.filter((s) => s.noisy).map((s) => s.label.toLowerCase());
  const verdict = noisy.length
    ? ` Most pages from ${noisy.join(" and ")} were not answered: check who is on call, or whether those alerts are worth waking someone for.`
    : "";
  return `${head}${tail}.${verdict}`;
}
