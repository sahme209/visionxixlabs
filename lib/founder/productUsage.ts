/**
 * Product usage (pure): how much customers actually use V19 across every workspace, from the
 * records the product writes anyway. Governed deployments (how many, how many succeeded, rollbacks,
 * desktop vs agent, which workspaces deploy) and V19 Hosting (servers reporting in, apps, rollouts
 * and previews, recent failures). Last 30 days against the 30 before. Read-only.
 */

export interface UsageExecution { org: string; at: string; status: string; conclusion: string | null; source: string; rollback: boolean }
export interface UsageServer { org: string; status: string; lastSeenAt: string | null }
export interface UsageRollout { org: string; at: string; status: string; kind: string; repo: string; reason: string | null }
export interface UsageInput { executions: UsageExecution[]; servers: UsageServer[]; apps: Array<{ org: string }>; rollouts: UsageRollout[] }

export interface PeriodStats { deployments: number; succeeded: number; failed: number; rollbacks: number; workspaces: number }
export interface ProductUsage {
  last30: PeriodStats;
  prev30: PeriodStats;
  /** Share of finished deployments that succeeded in the last 30 days; null with none finished. */
  successRate: number | null;
  bySource: Array<{ source: string; count: number }>;
  /** Deployments per UTC day for the last 30 days, oldest first. */
  daily: Array<{ day: string; count: number; failed: number }>;
  topWorkspaces: Array<{ org: string; deployments: number; failed: number }>;
  hosting: {
    serversOnline: number; serversPending: number; serversQuiet: number; workspacesHosting: number; apps: number;
    rollouts30: number; previews30: number; healthy30: number; failed30: number;
    recentFailures: Array<{ org: string; at: string; repo: string; reason: string | null; kind: string }>;
  };
}

const DAY = 86_400_000;
const FAILED = new Set(["failure", "timed_out", "cancelled", "startup_failure", "action_required"]);
/** A server that reported within this window counts as online. */
export const ONLINE_MS = 10 * 60_000;

function stats(rows: UsageExecution[]): PeriodStats {
  return {
    deployments: rows.length,
    succeeded: rows.filter((r) => r.conclusion === "success").length,
    failed: rows.filter((r) => r.conclusion !== null && FAILED.has(r.conclusion)).length,
    rollbacks: rows.filter((r) => r.rollback).length,
    workspaces: new Set(rows.map((r) => r.org)).size,
  };
}

export function productUsage(input: UsageInput, now: Date): ProductUsage {
  const t = now.getTime();
  const inRange = (iso: string, from: number, to: number) => { const v = Date.parse(iso); return Number.isFinite(v) && v > from && v <= to; };
  const last = input.executions.filter((e) => inRange(e.at, t - 30 * DAY, t));
  const prev = input.executions.filter((e) => inRange(e.at, t - 60 * DAY, t - 30 * DAY));
  const l = stats(last);
  const finished = l.succeeded + l.failed;

  const sources = new Map<string, number>();
  for (const e of last) sources.set(e.source, (sources.get(e.source) ?? 0) + 1);

  const daily: ProductUsage["daily"] = [];
  for (let i = 29; i >= 0; i--) {
    const day = new Date(t - i * DAY).toISOString().slice(0, 10);
    const rows = last.filter((e) => e.at.slice(0, 10) === day);
    daily.push({ day, count: rows.length, failed: rows.filter((r) => r.conclusion !== null && FAILED.has(r.conclusion)).length });
  }

  const perOrg = new Map<string, { deployments: number; failed: number }>();
  for (const e of last) {
    const o = perOrg.get(e.org) ?? { deployments: 0, failed: 0 };
    o.deployments++;
    if (e.conclusion !== null && FAILED.has(e.conclusion)) o.failed++;
    perOrg.set(e.org, o);
  }

  const live = input.servers.filter((s) => s.status === "active");
  const online = live.filter((s) => s.lastSeenAt !== null && t - Date.parse(s.lastSeenAt) <= ONLINE_MS);
  const rollouts = input.rollouts.filter((r) => inRange(r.at, t - 30 * DAY, t));
  const failedRollouts = rollouts.filter((r) => r.status === "failed").sort((a, b) => b.at.localeCompare(a.at));

  return {
    last30: l,
    prev30: stats(prev),
    successRate: finished > 0 ? Math.round((l.succeeded / finished) * 1000) / 1000 : null,
    bySource: [...sources.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count),
    daily,
    topWorkspaces: [...perOrg.entries()].map(([org, v]) => ({ org, ...v })).sort((a, b) => b.deployments - a.deployments || a.org.localeCompare(b.org)).slice(0, 8),
    hosting: {
      serversOnline: online.length,
      serversPending: input.servers.filter((s) => s.status === "pending").length,
      serversQuiet: live.length - online.length,
      workspacesHosting: new Set(live.map((s) => s.org)).size,
      apps: input.apps.length,
      rollouts30: rollouts.length,
      previews30: rollouts.filter((r) => r.kind === "preview").length,
      healthy30: rollouts.filter((r) => r.status === "healthy" || r.status === "superseded" || r.status === "removed").length,
      failed30: failedRollouts.length,
      recentFailures: failedRollouts.slice(0, 6).map(({ org, at, repo, reason, kind }) => ({ org, at, repo, reason, kind })),
    },
  };
}
