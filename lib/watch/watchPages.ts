/**
 * V19 Watch joins the incident loop outside the production guard: when Watch acts on a failing release (it notified
 * or rolled back), one deployment incident opens (id `wtinc_…`, derived from the Watch action), so V19 On-call pages
 * whoever is on call by policy. It resolves itself once the service reads healthy again. Production environments with
 * the guard on (`guard:strict`) are left to the guard, which already pages failing Watch services there, so nobody
 * is paged twice. Pure rules; IO in watchPagesServer.ts.
 */
import { createHash } from "node:crypto";

export const WATCH_INCIDENT_PREFIX = "wtinc_";
export const WATCH_REPORTER = "v19_watch";
/** Watch actions this recent are considered; older ones were handled already. */
export const WATCH_PAGE_WINDOW_MS = 2 * 3_600_000;
type Severity = "low" | "medium" | "high";

export interface WatchPageAction {
  triggerId: string; action: string; outcome: string; reasons: string[];
  serviceName: string; repositoryFullName: string;
  environmentName: string | null; environmentTier: string | null; environmentTags: string[];
}

export interface WatchPage { id: string; triggerId: string; severity: Severity; title: string; summary: string }

export function watchIncidentId(triggerId: string): string {
  return `${WATCH_INCIDENT_PREFIX}${createHash("sha256").update(triggerId).digest("hex").slice(0, 32)}`;
}

/** The guard pages failing Watch services on guarded production; everything else pages here. A by-hand rollback never pages. */
export function watchShouldPage(a: Pick<WatchPageAction, "action" | "environmentTier" | "environmentTags">): boolean {
  if (a.action === "manual_rollback") return false;
  return !(a.environmentTier === "prod" && a.environmentTags.includes("guard:strict"));
}

export function watchSeverity(tier: string | null): Severity {
  return tier === "prod" ? "high" : tier === "stage" || tier === "preprod" ? "medium" : "low";
}

export function describeWatchPage(a: WatchPageAction): { title: string; summary: string } {
  const where = a.environmentName ? ` in ${a.environmentName}` : "";
  const title = `${a.serviceName}${where} is failing V19 Watch after a release`.slice(0, 240);
  const did = a.outcome === "rollback_started" ? "V19 started a rollback." : a.outcome === "notified" ? "V19 notified the team." : `Rollback: ${a.outcome.replace(/_/g, " ")}.`;
  const summary = [`${a.repositoryFullName}: ${a.reasons.slice(0, 3).join(" ")}`.trim(), did, "V19 resolves this incident when the service reads healthy again. Open Watch to see the checks."].join(" ").slice(0, 600);
  return { title, summary };
}

export function planWatchPages(input: {
  actions: readonly WatchPageAction[];
  /** Open wtinc_ incidents with the service's verdict now, when it was read. */
  open: ReadonlyArray<{ id: string; verdict: string | null }>;
}): { open: WatchPage[]; resolve: string[] } {
  const pages = input.actions.filter(watchShouldPage).map((a) => ({ id: watchIncidentId(a.triggerId), triggerId: a.triggerId, severity: watchSeverity(a.environmentTier), ...describeWatchPage(a) }));
  const resolve = input.open.filter((o) => o.verdict === "healthy").map((o) => o.id);
  return { open: pages, resolve };
}
