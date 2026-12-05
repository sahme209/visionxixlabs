/**
 * Offline policy for the desktop app. Pure: no I/O.
 *
 * - Reads (GET) may be answered from data V19 saved earlier, except anything
 *   that touches sign-in, keys, pairing or other credentials.
 * - Changes are never sent while the device is offline and never replay by
 *   themselves later. The single exception is an approval vote the person cast
 *   from the tray, which the vote queue sends once the device is back (if it is
 *   still recent). Deploys, merges, rollbacks and runs are never queued.
 */

export type OfflineActionClass = "deploy" | "change";

const NEVER_CACHE = /\/(?:session|sessions|api-keys|pair|identity|identity-providers|credentials?|secrets?|tokens?|auth|access|handoff|mcp|billing|crash-reports)(?:\/|$|\?)/i;
const DEPLOY_LIKE = /\/(?:deploy[a-z-]*|deployments?|executions?|execute|rollouts?|rollback|releases?|merge[a-z-]*|promot[a-z-]*|restart|runs?|pipeline-runs|cancel-superseded|auto-cancel|batch|airflow)(?:\/|$|\?)/i;

/** True when a successful GET response for this path may be saved for offline reading. */
export function isOfflineCacheablePath(path: string): boolean {
  if (!path.startsWith("/api/desktop/")) return false;
  if (path.length > 400 || /[?&](?:token|code|state|key)=/i.test(path)) return false;
  return !NEVER_CACHE.test(path);
}

/** Classifies a change so the offline message can say exactly what did not happen. */
export function classifyOfflineAction(path: string): OfflineActionClass {
  return DEPLOY_LIKE.test(path) ? "deploy" : "change";
}

export function offlineActionMessage(path: string): string {
  return classifyOfflineAction(path) === "deploy"
    ? "You're offline, so this wasn't sent and nothing was deployed or changed. Deploys never run while V19 is offline and don't start by themselves when you reconnect. Start it again once you're back online."
    : "You're offline, so this wasn't sent and nothing changed. Try again once you're back online.";
}

/** Error strings the native client returns when the service could not be reached at all. */
export function isUnreachableError(message: string): boolean {
  return /could not be reached|did not respond in time|failed before a verified response/i.test(message);
}

/** Only "could not be reached" proves the request never left; a timeout might have been delivered. */
export function isDefinitelyNotSent(message: string): boolean {
  return /could not be reached/i.test(message);
}
