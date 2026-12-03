/**
 * Standby copy health — pure kernel, no I/O.
 *
 * A standby copy is a Forgejo / Gitea pull mirror of a repository that lives
 * somewhere else (usually GitHub). Forgejo refreshes it on its own schedule;
 * V19 only reads the last refresh time and says whether the copy can be
 * trusted as a fallback. The same rules are used by the cockpit
 * (/dashboard/repositories) and by scripts/forge/check-standby.mjs.
 *
 * Kept free of imports so Node can run it directly (type stripping) from the
 * ops scripts.
 */

export type StandbyCopyState =
  /** Refreshed within twice its own refresh interval (and within the caller's limit). */
  | "fresh"
  /** Older than that, but refreshed in the last 24 hours. */
  | "late"
  /** Not refreshed for more than 24 hours. Do not rely on it as a fallback. */
  | "stale"
  /** Automatic refresh is switched off on the server (interval 0). */
  | "refresh_off"
  /** The server has never finished a refresh, or reported no usable time. */
  | "never_synced";

export interface StandbyCopyInput {
  /** Forgejo `mirror_updated` (ISO time). Go's zero time counts as never. */
  mirrorUpdatedAt: string | null | undefined;
  /** Forgejo `mirror_interval`, a Go duration such as "10m0s" or "8h0m0s". */
  mirrorInterval: string | null | undefined;
  now: Date;
  /** Optional stricter limit for "fresh", e.g. 60 for V19's own one-hour rule. */
  maxFreshMinutes?: number;
}

export interface StandbyCopyAssessment {
  state: StandbyCopyState;
  /** Whole minutes since the last refresh; null when never refreshed. */
  ageMinutes: number | null;
  /** Refresh interval in minutes; null when off or unreadable. */
  intervalMinutes: number | null;
}

/** Forgejo's default mirror interval, used when the server reports none. */
export const DEFAULT_MIRROR_INTERVAL_MINUTES = 8 * 60;
const STALE_AFTER_MINUTES = 24 * 60;

/** Parses a Go duration ("1h30m0s", "10m", "45s") into minutes. Null if unreadable. */
export function parseGoDurationMinutes(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "" || text.length > 32) return null;
  if (text === "0" || text === "0s") return 0;
  const pattern = /(\d+(?:\.\d+)?)(h|ms|m|s)/gy;
  let total = 0;
  let consumed = 0;
  for (const match of text.matchAll(pattern)) {
    const amount = Number(match[1]);
    const unit = match[2];
    total += unit === "h" ? amount * 60 : unit === "m" ? amount : unit === "s" ? amount / 60 : amount / 60_000;
    consumed += match[0].length;
  }
  if (consumed !== text.length || !Number.isFinite(total)) return null;
  return total;
}

function parseTime(value: string | null | undefined): number | null {
  if (typeof value !== "string" || value.startsWith("0001-01-01")) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function assessStandbyCopy(input: StandbyCopyInput): StandbyCopyAssessment {
  const parsedInterval = parseGoDurationMinutes(input.mirrorInterval);
  const updated = parseTime(input.mirrorUpdatedAt);
  const ageMinutes = updated === null ? null : Math.max(0, Math.floor((input.now.getTime() - updated) / 60_000));

  if (parsedInterval === 0) {
    return { state: "refresh_off", ageMinutes, intervalMinutes: null };
  }
  const intervalMinutes = parsedInterval ?? DEFAULT_MIRROR_INTERVAL_MINUTES;
  if (ageMinutes === null) {
    return { state: "never_synced", ageMinutes: null, intervalMinutes };
  }
  const freshLimit = Math.min(
    2 * intervalMinutes,
    input.maxFreshMinutes !== undefined && input.maxFreshMinutes > 0 ? input.maxFreshMinutes : Number.POSITIVE_INFINITY,
  );
  const state: StandbyCopyState = ageMinutes <= freshLimit ? "fresh"
    : ageMinutes <= STALE_AFTER_MINUTES ? "late"
    : "stale";
  return { state, ageMinutes, intervalMinutes };
}

/** Plain-language one-liner for the cockpit and the ops script. */
export function describeStandbyCopy(assessment: StandbyCopyAssessment): string {
  const age = assessment.ageMinutes === null ? null
    : assessment.ageMinutes < 60 ? `${assessment.ageMinutes} min ago`
    : assessment.ageMinutes < 48 * 60 ? `${Math.floor(assessment.ageMinutes / 60)} h ago`
    : `${Math.floor(assessment.ageMinutes / 1440)} days ago`;
  switch (assessment.state) {
    case "fresh": return `Up to date · refreshed ${age}`;
    case "late": return `Behind · last refreshed ${age}`;
    case "stale": return `Stale · last refreshed ${age}; don't rely on it as a fallback`;
    case "refresh_off": return "Automatic refresh is off on the server";
    case "never_synced": return "Not refreshed yet";
  }
}
