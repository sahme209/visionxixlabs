/**
 * How long a workspace took from sign-up (its first owner joining) to its first governed deploy.
 * Shown to the customer on their first receipt and, as a median, to the founder on the funnel.
 * Pure. A time that is missing, unreadable or negative is never shown.
 */
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

export function durationWords(ms: number): string {
  if (ms < MINUTE) return "under a minute";
  if (ms < HOUR) { const m = Math.round(ms / MINUTE); return `${m} minute${m === 1 ? "" : "s"}`; }
  if (ms < 2 * DAY) { const h = Math.round(ms / HOUR); return `${h} hour${h === 1 ? "" : "s"}`; }
  const d = Math.round(ms / DAY); return `${d} days`;
}

/** Milliseconds from sign-up to the first deploy, or null when either time is unknown or out of order. */
export function timeToFirstDeployMs(signedUpAt: string | null | undefined, firstDeployAt: string | null | undefined): number | null {
  if (!signedUpAt || !firstDeployAt) return null;
  const ms = Date.parse(firstDeployAt) - Date.parse(signedUpAt);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/** "From sign-up to this deploy: 23 minutes." or null. */
export function timeToFirstDeployLine(signedUpAt: string | null | undefined, firstDeployAt: string | null | undefined): string | null {
  const ms = timeToFirstDeployMs(signedUpAt, firstDeployAt);
  return ms === null ? null : `From sign-up to this deploy: ${durationWords(ms)}.`;
}

/** Median over workspaces that have deployed; null with none. */
export function medianTimeToFirstDeploy(pairs: ReadonlyArray<{ signedUpAt: string | null; firstDeployAt: string | null }>): { ms: number; workspaces: number } | null {
  const xs = pairs.map((p) => timeToFirstDeployMs(p.signedUpAt, p.firstDeployAt)).filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (!xs.length) return null;
  const m = Math.floor(xs.length / 2);
  return { ms: xs.length % 2 ? xs[m] : Math.round((xs[m - 1] + xs[m]) / 2), workspaces: xs.length };
}
