/**
 * V19 Hosting joins the incident loop: a firing Hosting alert (site down, error rate, slow responses, a failed or
 * missed job) opens one deployment incident (id `hsinc_…`, derived from the alert), so it shows on Tickets and V19
 * On-call pages whoever is on call through the workspace's escalation policy. When the alert resolves the incident
 * resolves (the page closes). Notices (crashes, failed deploys, canary rollbacks) only notify, as before: a deploy
 * failure already pages as a failed deployment. Pure rules; IO in hostingPagesServer.ts. No runtime imports beyond hashing.
 */
import { createHash } from "node:crypto";

export const HOSTING_INCIDENT_PREFIX = "hsinc_";
/** Shown as the reporter: no person reported these. */
export const HOSTING_REPORTER = "v19_hosting";
/** Firing alerts that page; every other kind is a notice and never pages. */
export const PAGING_ALERT_KINDS = ["down", "error_rate", "slow", "job_failed", "job_missed"] as const;
type PagingKind = (typeof PAGING_ALERT_KINDS)[number];
type Severity = "low" | "medium" | "high";

export interface HostingPageAlert {
  id: string;
  appId: string;
  appName: string;
  kind: string;
  state: string;
  summary: string;
  startedAt: Date;
  environmentName: string | null;
  environmentTier: string | null;
}

export interface HostingPage { id: string; alertId: string; severity: Severity; title: string; summary: string }

/** Stable per alert, so one alert never opens two incidents however often the sweep sees it. */
export function hostingIncidentId(alertId: string): string {
  return `${HOSTING_INCIDENT_PREFIX}${createHash("sha256").update(alertId).digest("hex").slice(0, 32)}`;
}

export function pagesFor(kind: string): kind is PagingKind {
  return (PAGING_ALERT_KINDS as readonly string[]).includes(kind);
}

/** Production pages high, staging medium, anything else low; slow responses and a missed job are one step lower. */
export function hostingSeverity(tier: string | null, kind: PagingKind): Severity {
  const base: Severity = tier === "prod" ? "high" : tier === "stage" || tier === "preprod" ? "medium" : "low";
  if (kind !== "slow" && kind !== "job_missed") return base;
  return base === "high" ? "medium" : "low";
}

const WHAT: Record<PagingKind, string> = {
  down: "is down",
  error_rate: "is returning server errors",
  slow: "is responding slowly",
  job_failed: "had a job fail",
  job_missed: "missed a scheduled job",
};

export function describeHostingPage(alert: HostingPageAlert, kind: PagingKind): { title: string; summary: string } {
  const where = alert.environmentName ? ` in ${alert.environmentName}` : "";
  const title = `${alert.appName}${where} ${WHAT[kind]}`.slice(0, 240);
  const summary = [
    alert.summary.trim().replace(/\.?$/, "."),
    "V19 resolves this incident when the V19 Hosting alert clears. Open Hosting → the app to read its logs and observability.",
  ].join(" ").slice(0, 600);
  return { title, summary };
}

/**
 * What to open and what to resolve. `open` lists incidents for firing alerts of a paging kind; `resolve` lists open
 * hsinc_ incidents whose alert has resolved. An incident whose alert could not be read is left alone, never resolved on a guess.
 */
export function planHostingPages(input: {
  firing: readonly HostingPageAlert[];
  open: ReadonlyArray<{ id: string; alert: Pick<HostingPageAlert, "state"> | null }>;
}): { open: HostingPage[]; resolve: string[] } {
  const pages: HostingPage[] = [];
  for (const alert of input.firing) {
    if (alert.state !== "firing" || !pagesFor(alert.kind)) continue;
    pages.push({ id: hostingIncidentId(alert.id), alertId: alert.id, severity: hostingSeverity(alert.environmentTier, alert.kind), ...describeHostingPage(alert, alert.kind) });
  }
  const resolve = input.open.filter((o) => o.alert && o.alert.state === "resolved").map((o) => o.id);
  return { open: pages, resolve };
}
