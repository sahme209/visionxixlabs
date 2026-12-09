/**
 * Embeddable status badge (pure). A small SVG customers can put in a README, wiki or runbook that
 * shows V19's current overall status, or one component's with ?component=<id>, and links back to /status. Text is fixed per verdict, so no
 * component detail or incident text is ever rendered into the image.
 */
import type { PublicStatusReport, StatusVerdict } from "./publicStatusBuilder";
import { STATUS_COMPONENTS, type StatusComponentId } from "./statusComponents";
import { formatUtcDay, UPTIME_WINDOWS_DAYS, windowUptime, type DayBar } from "./statusHistory";

const BADGE: Record<StatusVerdict, { text: string; color: string }> = {
  operational: { text: "operational", color: "#2ea44f" },
  degraded: { text: "degraded", color: "#57606a" },
  down: { text: "outage", color: "#cf222e" },
  unknown: { text: "unknown", color: "#6e7781" },
};

/** Rough width for 11px Verdana-like text, enough for these fixed labels. */
const textWidth = (s: string) => Math.round(s.length * 6.6 + 10);

export function statusBadgeSvg(verdict: StatusVerdict, label = "V19 status"): string {
  const { text, color } = BADGE[verdict] ?? BADGE.unknown;
  return badgeSvg(label, text, color);
}

/** Two-part badge. Callers pass only fixed labels and numbers, never free text. */
function badgeSvg(label: string, text: string, color: string): string {
  const lw = textWidth(label), rw = textWidth(text), w = lw + rw;
  const title = `${label}: ${text}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${title}">
  <title>${title}</title>
  <linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>
  <clipPath id="r"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#24292f"/><rect x="${lw}" width="${rw}" height="20" fill="${color}"/><rect width="${w}" height="20" fill="url(#s)"/></g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${lw / 2}" y="14">${label}</text>
    <text x="${lw + rw / 2}" y="14">${text}</text>
  </g>
</svg>
`;
}

export const STATUS_BADGE_PATH = "/status/badge.svg";

/**
 * Which badge to draw for a request. No component: the overall status. A known component id: that
 * component's own verdict, labelled with its public name. Anything else is null (the route answers
 * 404), so a typo never shows a reassuring "operational".
 */
export function badgeFor(report: Pick<PublicStatusReport, "overall" | "components"> | null, component: string | null): { verdict: StatusVerdict; label: string } | null {
  if (!component) return { verdict: report?.overall ?? "unknown", label: "V19 status" };
  if (!Object.prototype.hasOwnProperty.call(STATUS_COMPONENTS, component)) return null;
  const id = component as StatusComponentId;
  const found = report?.components.find((c) => c.id === id);
  return { verdict: found?.verdict ?? "unknown", label: `V19 ${STATUS_COMPONENTS[id]}` };
}

export const UPTIME_BADGE_PATH = "/status/uptime.svg";

/** Parses ?days=; only the windows shown on /status (7, 30, 90) are accepted. Missing means 30. */
export function uptimeBadgeDays(value: string | null): number | null {
  if (value === null) return 30;
  const n = Number(value);
  return (UPTIME_WINDOWS_DAYS as readonly number[]).includes(n) && String(n) === value ? n : null;
}

/**
 * Uptime badge: the share of hours checked and operational over the window, the same number /status
 * shows. Grey, not green, because it is a measurement rather than a promise; "no data" when nothing
 * was checked, never a number. Null bars mean the history could not be read: that says "unknown",
 * never "no data", because checks did run. Null for an unknown component id, like the status badge.
 */
export function uptimeBadgeFor(bars: readonly DayBar[] | null, component: string | null, days: number, now: Date): { label: string; text: string } | null {
  let label = "V19 uptime";
  if (component) {
    if (!Object.prototype.hasOwnProperty.call(STATUS_COMPONENTS, component)) return null;
    label = `V19 ${STATUS_COMPONENTS[component as StatusComponentId]} uptime`;
  }
  const w = bars ? windowUptime(bars, now, days) : null;
  const p = w?.operationalPercent ?? null;
  // While checks cover less than the window, say so instead of labelling a shorter period as N days.
  const period = w?.partial && w.since ? `since ${formatUtcDay(w.since)}` : `${days} d`;
  if (!bars) return { label, text: `unknown (${days} d)` };
  return { label, text: `${p === null ? "no data" : `${p}%`} (${period})` };
}

export function uptimeBadgeSvg(badge: { label: string; text: string }): string {
  return badgeSvg(badge.label, badge.text, "#57606a");
}
