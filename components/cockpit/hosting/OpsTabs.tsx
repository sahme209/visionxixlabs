"use client";
/**
 * V19 Hosting operations for one app: Observability (traffic, status codes, latency, bandwidth, uptime, busiest
 * paths, runtime events), Scaling (copies and per-copy limits), Jobs (scheduled and on-demand commands with run
 * history), Automation (Git auto-deploy and deploy hooks) and app-level variables. Reads /ops; writes go through it.
 */
import { MAX_RATE_LIMITS, RATE_LIMIT_WINDOWS, WINDOW_LABEL, describeRateLimit, rateLimitHitsLine, type RateLimitAction, type RateLimitRule, type RateLimitWindow } from "@/lib/hosting/hostingRateLimits";
import { EMPTY_MANAGED_SETS, FIREWALL_METHODS, MANAGED_SETS, MANAGED_SET_IDS, describeFirewallRule, firewallHitsLine, newFirewallRuleId, type FirewallAction, type FirewallRule, type FirewallRuleHits, type ManagedRuleSets, type ManagedSetMode } from "@/lib/hosting/hostingFirewallRules";
import { Fragment, useState, type ReactNode } from "react";
import { DEFAULT_URL_STYLE, describeUrlStyle, type TrailingSlash, type UrlStyle } from "@/lib/hosting/hostingRouting";
import { describeCron, describeLimits, MAX_VARIABLES_PER_SCOPE, PREVIEW_SCOPE, scopeLabel } from "@/lib/hosting/hostingOps";
import { parseEnvPaste, planPaste, problemText } from "@/lib/hosting/hostingEnvPaste";
import { durationLabel } from "@/lib/hosting/hostingDisplay";
import { describeWorker } from "@/lib/hosting/hostingWorker";
import { privateUrl } from "@/lib/hosting/hostingNetwork";
import { DEFAULT_DISK_BACKUPS, MAX_DISK_BACKUPS_KEPT, MAX_MOUNT_PATH_LENGTH, checkMountPath, describeDisk, type DiskBackups } from "@/lib/hosting/hostingDisk";
import { bytesLabel } from "@/lib/hosting/hostingDatabases";
import { DEFAULT_PRE_DEPLOY_MINUTES, MAX_PRE_DEPLOY_LENGTH, MAX_PRE_DEPLOY_MINUTES, describePreDeploy, validatePreDeploy } from "@/lib/hosting/hostingPreDeploy";
import { NO_BUILD_FILTERS, describeBuildFilters, validateBuildFilters, type BuildFilters } from "@/lib/hosting/hostingBuildFilters";
import { errorText, StatusDot, StatusPill, timeAgo, type Tone } from "./hostingUi";
import { SetupAssist } from "@/components/cockpit/SetupAssist";
import type { SetupRow, SetupValues } from "@/lib/setupAssist/setupAssist";
import { describeAutoscale, type Autoscale } from "@/lib/hosting/hostingAutoscale";

const rowsOf = (v: unknown): SetupRow[] => (Array.isArray(v) ? v.filter((r): r is SetupRow => !!r && typeof r === "object" && !Array.isArray(r)) : []);
const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : typeof v === "number" ? String(v) : fallback);

export type Range = "1h" | "24h" | "7d";
interface TrafficPoint { at: string; requests: number; status2xx: number; status3xx: number; status4xx: number; status5xx: number; p50Ms: number | null; p95Ms: number | null; bytesOut: number; probeOk: boolean | null }
interface Summary { requests: number; errorRate: number | null; p50Ms: number | null; p95Ms: number | null; bytesOut: number; uptime: number | null; probes: number; avgProbeMs: number | null }
interface TopPath { path: string; method: string; count: number; errors: number; p95Ms: number | null }
export interface OpsEnv {
  targetId: string; environmentId: string; environmentName: string; tier: string; slot: string;
  scale: { instances: number; cpuLimit: number | null; memoryLimitMb: number | null };
  autoscale?: Autoscale | null; autoscaledAt?: string | null;
  gradualRollout?: { steps: number[]; stepMinutes: number | null; autoRollback: boolean; describe: string };
  autoDeploy: { branch: string; actsAs: string | null; waitChecks: boolean; checks: { state: string; note: string; at: string | null; waitingSha: string | null } | null } | null; deployHook: { branch: string | null; actsAs: string | null } | null; runJobs: boolean;
  traffic: { summary: Summary; points: TrafficPoint[]; topPaths: TopPath[]; lastSampleAt: string | null };
}
export interface Ops {
  range: Range; from: string; to: string; environments: OpsEnv[];
  events: Array<{ id: string; kind: string; detail: string; slot: string; environmentName: string | null; at: string }>;
  jobs: Array<{ name: string; schedule: string; command: string; describe: string; nextRunAt: string | null; missedAt?: string | null }>; jobsRunIn: string | null;
  jobRuns: Array<{ id: string; name: string; trigger: string; command?: string | null; status: string; exitCode: number | null; logTail: string | null; startedAt: string | null; finishedAt: string | null; createdAt: string }>;
  variables: Record<string, Record<string, string>>; canEdit: boolean;
  alerts: { settings: AlertSettingsView; recent: AlertRow[] };
  routing?: RoutingView;
  logDrain?: LogDrainView;
  /** Per environment, the disk's backups on its server (null when the app has no disk). */
  diskBackups?: DiskBackupEnv[] | null;
}
export interface LogDrainView { url: string | null; streams: Array<"build" | "deploy" | "app">; lastOk: boolean | null; lastError: string | null; lastAt: string | null }
export interface DiskBackupEnv {
  targetId: string; known: boolean; backups: Array<{ file: string; sizeBytes: number; at: string }>;
  lastBackupAt: string | null; lastBackupError: string | null; backupRequested: boolean;
  restoring: string | null; lastRestoreAt: string | null; lastRestoreError: string | null;
}

export interface RoutingView {
  worker?: { since: string } | null;
  redirects: Array<{ from: string; to: string; status: number }>; rewrites?: Array<{ from: string; to: string }>;
  domainRedirects?: Array<{ from: string; to: string; status: number }>; domains?: string[]; headers: Array<{ path: string; name: string; value: string }>;
  protect: "previews" | "non_production"; passwordSet: boolean; firewall: { blockIps: string[]; allowIps: string[]; rules?: FirewallRule[]; managed?: ManagedRuleSets; rateLimits?: RateLimitRule[] };
  firewallHits?: FirewallRuleHits[] | null;
  maintenance?: { environmentIds: string[]; message: string; allowIps: string[] };
  automation?: { createdAt: string } | null;
  memberSignIn?: { changedAt: string; available: boolean } | null;
  urls?: UrlStyle;
  branchPreviews?: string[];
  branchDomains?: Array<{ branch: string; domain: string }>;
  buildFilters?: BuildFilters;
  preDeploy?: { command: string; timeoutMinutes: number } | null;
  disk?: { mountPath: string; backups?: DiskBackups } | null;
  diskDeleteRequestedAt?: string | null;
}
export interface AlertSettingsView {
  email: boolean; environments: "all" | "not_dev" | "production"; slack: string | null; webhook: string | null;
  rules: { down: boolean; crashes: boolean; deployFailed: boolean; newErrors: boolean; releaseWorse?: boolean; deploySucceeded?: boolean; jobFailed?: boolean; jobMissed?: boolean; diskLow?: boolean; errorRatePct: number | null; p95Ms: number | null; monthlyRequests?: number | null; monthlyGb?: number | null };
}
export interface AlertRow { id: string; kind: string; state: string; slot: string; environmentName: string | null; summary: string; resolvedSummary: string | null; startedAt: string; resolvedAt: string | null; delivered: string[] }
export type OpsAction = (payload: Record<string, unknown>, done: string) => Promise<{ ok: boolean; data?: Record<string, unknown> }>;

// ---------- formatting ----------
export const fmtCount = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
export const fmtBytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} KB` : `${Math.round(b)} B`);
export const fmtPct = (r: number | null, digits = 2) => (r === null ? "—" : `${(r * 100).toFixed(r === 1 || r === 0 ? 0 : digits)}%`);
export const fmtMs = (ms: number | null) => (ms === null ? "—" : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`);
const RANGE_LABEL: Record<Range, string> = { "1h": "Last hour", "24h": "Last 24 hours", "7d": "Last 7 days" };
const EVENT: Record<string, { label: string; tone: Tone }> = {
  crashed: { label: "Crashed and restarted", tone: "bad" }, out_of_memory: { label: "Out of memory", tone: "bad" }, restarted: { label: "Restarted", tone: "warn" },
  recovered: { label: "Recovered", tone: "ok" }, down: { label: "Health check failing", tone: "bad" }, up: { label: "Health check passing again", tone: "ok" },
  scaled: { label: "Scaled", tone: "busy" }, limits_applied: { label: "Limits applied", tone: "busy" },
};
const ALERT_TITLE: Record<string, string> = { down: "Down", error_rate: "High error rate", slow: "Slow responses", crashed: "Crashed", out_of_memory: "Out of memory", deploy_failed: "Deploy failed", canary_rolled_back: "Rollout rolled back", new_error: "New error", release_worse: "Release looks worse", usage_limit: "Monthly limit", deploy_succeeded: "Deployed", job_failed: "Job failed", job_missed: "Job did not start", disk_low: "Server disk low" };
const alertTitle = (a: AlertRow) => `${ALERT_TITLE[a.kind] ?? a.kind}${a.environmentName ? ` · ${a.environmentName}` : ""}`;
const RUN: Record<string, { label: string; tone: Tone }> = { requested: { label: "Queued", tone: "busy" }, running: { label: "Running", tone: "busy" }, succeeded: { label: "Succeeded", tone: "ok" }, failed: { label: "Failed", tone: "bad" } };

export function Panel({ title, note, actions, children }: { title: string; note?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="hosting-card p-4">
      <div className="flex flex-wrap items-start gap-3"><div className="min-w-0"><h2 className="text-sm font-medium">{title}</h2>{note && <p className="mt-1 text-xs text-zinc-400">{note}</p>}</div>{actions && <div className="ml-auto flex flex-wrap gap-2">{actions}</div>}</div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

// ---------- header strip ----------
export function OpsStrip({ ops }: { ops: Ops | null }) {
  const live = ops?.environments.find((e) => e.traffic.summary.requests > 0 || e.traffic.summary.probes > 0) ?? ops?.environments[ops.environments.length - 1];
  const s = live?.traffic.summary;
  const items: Array<[string, string, Tone | null]> = [
    ["Requests · 24h", s ? fmtCount(s.requests) : "—", null],
    ["Errors", s ? fmtPct(s.errorRate) : "—", s && s.errorRate !== null && s.errorRate > 0.01 ? "bad" : null],
    ["p95 latency", s ? fmtMs(s.p95Ms) : "—", s && s.p95Ms !== null && s.p95Ms > 1000 ? "warn" : null],
    ["Uptime", s ? fmtPct(s.uptime) : "—", s && s.uptime !== null && s.uptime < 0.999 ? "warn" : s?.uptime ? "ok" : null],
    ["Bandwidth", s ? fmtBytes(s.bytesOut) : "—", null],
  ];
  return (
    <dl className="hosting-strip mt-4" aria-label={live ? `Traffic of ${live.environmentName}, last 24 hours` : "Traffic"}>
      {items.map(([k, v, tone]) => <div key={k}><dt>{k}</dt><dd className="flex items-center gap-2">{tone && <StatusDot tone={tone} />}{v}</dd></div>)}
      <div className="hosting-strip-note"><dt>Environment</dt><dd className="text-sm">{live?.environmentName ?? "—"}</dd></div>
    </dl>
  );
}

// ---------- charts ----------
function useHover() { const [i, setI] = useState<number | null>(null); return [i, setI] as const; }
const timeLabel = (at: string, range: Range) => new Date(at).toLocaleString(undefined, range === "7d" ? { weekday: "short", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" });

function RequestsChart({ points, range }: { points: TrafficPoint[]; range: Range }) {
  const [hover, setHover] = useHover();
  const max = Math.max(1, ...points.map((p) => p.requests));
  const w = 100 / Math.max(points.length, 1);
  const h = hover !== null ? points[hover] : null;
  const total = points.reduce((a, p) => a + p.requests, 0);
  return (
    <div className="hosting-chart" onMouseLeave={() => setHover(null)}>
      <div className="hosting-chart-head"><span className="hosting-legend"><i data-k="2xx" />2xx</span><span className="hosting-legend"><i data-k="3xx" />3xx</span><span className="hosting-legend"><i data-k="4xx" />4xx</span><span className="hosting-legend"><i data-k="5xx" />5xx</span>
        <span className="ml-auto text-zinc-300">{h ? <>{timeLabel(h.at, range)} · <b className="text-zinc-50">{fmtCount(h.requests)}</b> requests{h.status5xx ? <span className="text-red-300"> · {h.status5xx} errors</span> : null}</> : <>{fmtCount(total)} requests · peak {fmtCount(max === 1 && total === 0 ? 0 : max)}</>}</span></div>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="hosting-chart-svg" role="img" aria-label={`Requests by status, ${total} in total`}>
        {[10, 20, 30].map((y) => <line key={y} x1="0" x2="100" y1={y} y2={y} className="grid" />)}
        {points.map((p, i) => {
          let y = 40;
          const segs = (["status2xx", "status3xx", "status4xx", "status5xx"] as const).map((k) => { const hh = (p[k] / max) * 38; y -= hh; return <rect key={k} x={i * w + w * 0.12} width={w * 0.76} y={y} height={hh} data-k={k.slice(6)} />; });
          return <g key={i} onMouseEnter={() => setHover(i)} data-active={hover === i || undefined}><rect x={i * w} width={w} y="0" height="40" className="hit" />{segs}</g>;
        })}
      </svg>
      <div className="hosting-chart-axis"><span>{points[0] ? timeLabel(points[0].at, range) : ""}</span><span>now</span></div>
    </div>
  );
}

function LatencyChart({ points, range }: { points: TrafficPoint[]; range: Range }) {
  const [hover, setHover] = useHover();
  const vals = points.flatMap((p) => [p.p95Ms ?? 0, p.p50Ms ?? 0]);
  const max = Math.max(10, ...vals) * 1.1;
  const step = points.length > 1 ? 100 / (points.length - 1) : 0;
  const path = (k: "p50Ms" | "p95Ms") => {
    let d = ""; let pen = false;
    points.forEach((p, i) => { const v = p[k]; if (v === null || p.requests === 0) { pen = false; return; } d += `${pen ? "L" : "M"}${(i * step).toFixed(2)},${(40 - (v / max) * 38).toFixed(2)} `; pen = true; });
    return d.trim();
  };
  const h = hover !== null ? points[hover] : null;
  return (
    <div className="hosting-chart" onMouseLeave={() => setHover(null)}>
      <div className="hosting-chart-head"><span className="hosting-legend"><i data-k="p95" />p95</span><span className="hosting-legend"><i data-k="p50" />p50</span>
        <span className="ml-auto text-zinc-300">{h ? <>{timeLabel(h.at, range)} · p50 <b className="text-zinc-50">{fmtMs(h.p50Ms)}</b> · p95 <b className="text-zinc-50">{fmtMs(h.p95Ms)}</b></> : "Request time at the proxy"}</span></div>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="hosting-chart-svg" role="img" aria-label="Latency, p50 and p95">
        {[10, 20, 30].map((y) => <line key={y} x1="0" x2="100" y1={y} y2={y} className="grid" />)}
        <path d={path("p95Ms")} className="lat p95" /><path d={path("p50Ms")} className="lat p50" />
        {points.map((_, i) => <rect key={i} x={i * step - step / 2} width={Math.max(step, 1)} y="0" height="40" className="hit" onMouseEnter={() => setHover(i)} />)}
        {hover !== null && <line x1={hover * step} x2={hover * step} y1="0" y2="40" className="cursor" />}
      </svg>
      <div className="hosting-chart-axis"><span>{points[0] ? timeLabel(points[0].at, range) : ""}</span><span>{fmtMs(Math.round(max))} max scale</span></div>
    </div>
  );
}

function UptimeBar({ points, range }: { points: TrafficPoint[]; range: Range }) {
  return (
    <div>
      <ol className="hosting-uptime" aria-label="Health checks over time">
        {points.map((p, i) => <li key={i} data-state={p.probeOk === null ? "none" : p.probeOk ? "ok" : "bad"} title={`${timeLabel(p.at, range)}: ${p.probeOk === null ? "no check" : p.probeOk ? "healthy" : "failing"}`} />)}
      </ol>
      <div className="hosting-chart-axis"><span>{points[0] ? timeLabel(points[0].at, range) : ""}</span><span>now</span></div>
    </div>
  );
}

// ---------- Observability ----------
export function ObservabilityTab({ ops, range, setRange }: { ops: Ops | null; range: Range; setRange: (r: Range) => void }) {
  const [envId, setEnvId] = useState<string | null>(null);
  if (!ops) return <div className="hosting-card h-64 animate-pulse" aria-busy="true" aria-label="Loading traffic" />;
  if (!ops.environments.length) return <p className="text-sm text-zinc-400">This app doesn&apos;t run anywhere yet.</p>;
  const env = ops.environments.find((e) => e.environmentId === envId) ?? ops.environments.find((e) => e.traffic.summary.requests > 0) ?? ops.environments[0];
  const s = env.traffic.summary;
  const errors4xx = env.traffic.points.reduce((a, p) => a + p.status4xx, 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="hosting-segment" role="group" aria-label="Environment">
          {ops.environments.map((e) => <button key={e.targetId} type="button" aria-pressed={e.targetId === env.targetId} onClick={() => setEnvId(e.environmentId)}>{e.environmentName}</button>)}
        </div>
        <div className="hosting-segment ml-auto" role="group" aria-label="Time range">
          {(["1h", "24h", "7d"] as const).map((r) => <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>)}
        </div>
      </div>
      <div className="hosting-kpis">
        <Kpi label="Requests" value={fmtCount(s.requests)} sub={RANGE_LABEL[range]} />
        <Kpi label="Server errors (5xx)" value={fmtPct(s.errorRate)} sub={`${fmtCount(errors4xx)} client errors (4xx)`} tone={s.errorRate !== null && s.errorRate > 0.01 ? "bad" : undefined} />
        <Kpi label="Latency p95" value={fmtMs(s.p95Ms)} sub={`p50 ${fmtMs(s.p50Ms)}`} tone={s.p95Ms !== null && s.p95Ms > 1000 ? "warn" : undefined} />
        <Kpi label="Uptime" value={fmtPct(s.uptime, 3)} sub={s.probes ? `${s.probes} checks · ${fmtMs(s.avgProbeMs)} avg` : "No checks yet"} tone={s.uptime === null ? undefined : s.uptime >= 0.999 ? "ok" : "warn"} />
        <Kpi label="Bandwidth out" value={fmtBytes(s.bytesOut)} sub={`${env.scale.instances} ${env.scale.instances === 1 ? "copy" : "copies"} serving`} />
      </div>
      {s.requests === 0 && s.probes === 0 ? (
        <Panel title="No traffic yet" note={`Traffic appears within a minute of the first request to ${env.environmentName}. The server reads its HTTPS proxy's access log, checks the health path every minute, and never sends request bodies or query strings to V19.`}><p className="text-sm text-zinc-400">{env.traffic.lastSampleAt ? `Last sample ${timeAgo(env.traffic.lastSampleAt)}.` : "Waiting for the first sample."}</p></Panel>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Requests" note="Every request the HTTPS proxy served, by status class."><RequestsChart points={env.traffic.points} range={range} /></Panel>
            <Panel title="Latency" note="Request-weighted across minutes; minute percentiles are exact."><LatencyChart points={env.traffic.points} range={range} /></Panel>
          </div>
          <Panel title="Uptime" note={`The server requests the health path every minute. ${fmtPct(s.uptime, 3)} healthy over ${RANGE_LABEL[range].toLowerCase()}.`}><UptimeBar points={env.traffic.points} range={range} /></Panel>
          <Panel title="Busiest paths" note="Query strings dropped; ids and long tokens shown as :id.">
            {env.traffic.topPaths.length === 0 ? <p className="text-sm text-zinc-500">None yet.</p> : (
              <table className="hosting-table">
                <thead><tr><th scope="col">Path</th><th scope="col" className="num">Requests</th><th scope="col" className="num">5xx</th><th scope="col" className="num">p95</th><th scope="col" className="w-1/4"><span className="sr-only">Share</span></th></tr></thead>
                <tbody>
                  {env.traffic.topPaths.map((p) => (
                    <tr key={`${p.method} ${p.path}`}>
                      <td className="hosting-mono"><span className="hosting-method">{p.method}</span> {p.path}</td>
                      <td className="num">{fmtCount(p.count)}</td>
                      <td className={`num ${p.errors ? "text-red-300" : "text-zinc-500"}`}>{p.errors}</td>
                      <td className="num">{fmtMs(p.p95Ms)}</td>
                      <td><div className="hosting-meter"><span style={{ width: `${(p.count / env.traffic.topPaths[0].count) * 100}%` }} /></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </>
      )}
      <Panel title="Alerts" note="Fired when an environment goes down, errors spike or responses slow down, and for crashes and failed deploys. Delivery and thresholds are under Settings.">
        <AlertHistory alerts={ops.alerts?.recent ?? []} />
      </Panel>
      <Panel title="Runtime events" note="Crashes, out-of-memory kills, failing health checks and scaling, as the server saw them. Crashes and outages are also in the audit trail.">
        <Events events={ops.events} />
      </Panel>
    </div>
  );
}

function AlertHistory({ alerts }: { alerts: AlertRow[] }) {
  if (!alerts.length) return <p className="cockpit-empty-line">No alerts. When one fires, it shows here with where it was sent.</p>;
  return (
    <ol className="hosting-timeline space-y-1">
      {alerts.slice(0, 15).map((a) => {
        const tone: Tone = a.state === "firing" ? "bad" : a.state === "resolved" || a.kind === "deploy_succeeded" ? "ok" : "warn";
        const sent = a.delivered.filter((d) => !d.startsWith("resolved:")).map((d) => d.replace(/^email:(\d+)$/, "email ($1)").replace(":failed", " (failed)")).join(", ");
        const lasted = a.resolvedAt && a.state === "resolved" ? durationLabel(a.startedAt, a.resolvedAt) : null;
        return (
          <li key={a.id} className="py-1.5 text-sm">
            <StatusDot tone={tone} /><span className="text-zinc-100">{alertTitle(a)}</span>
            <span className="ml-2"><StatusPill label={a.state === "firing" ? "Firing" : a.state === "resolved" ? `Resolved${lasted ? ` after ${lasted}` : ""}` : a.kind === "deploy_succeeded" ? "Live" : "Notice"} tone={tone} /></span>
            <span className="ml-2 text-xs text-zinc-500">{timeAgo(a.startedAt)}</span>
            <p className="text-xs text-zinc-400">{a.summary}{a.resolvedSummary ? ` ${a.resolvedSummary}` : ""}</p>
            <p className="text-[12px] text-zinc-500">{sent ? `Sent to ${sent}` : "Not sent: no destination was set"}</p>
          </li>
        );
      })}
    </ol>
  );
}

export function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: Tone }) {
  return <div className="hosting-card hosting-kpi-card p-4"><p className="hosting-eyebrow flex items-center gap-1.5">{tone && <StatusDot tone={tone} />}{label}</p><p className="hosting-kpi mt-2">{value}</p>{sub && <p className="mt-1 truncate text-xs text-zinc-400">{sub}</p>}</div>;
}

function Events({ events }: { events: Ops["events"] }) {
  if (!events.length) return <p className="cockpit-empty-line">Nothing unusual. Crashes, restarts and outages would show here.</p>;
  return (
    <ol className="hosting-timeline space-y-1">
      {events.map((e) => { const k = EVENT[e.kind] ?? { label: e.kind, tone: "idle" as Tone }; return (
        <li key={e.id} className="py-1.5 text-sm"><StatusDot tone={k.tone} /><span className="text-zinc-100">{k.label}</span>{e.environmentName && <span className="text-zinc-400"> · {e.environmentName}</span>}<span className="ml-2 text-xs text-zinc-500">{timeAgo(e.at)}</span>{e.detail && <p className="text-xs text-zinc-400">{e.kind === "limits_applied" ? describeLimits(e.detail) : e.detail}</p>}</li>
      ); })}
    </ol>
  );
}

// ---------- Scaling ----------
type ScalePreset = { targetId: string; version: number; instances?: number; cpuLimit?: number; memoryLimitMb?: number };
export function ScalingTab({ ops, act, busy, after }: { ops: Ops | null; act: OpsAction; busy: boolean; after?: (env: OpsEnv, canEdit: boolean) => ReactNode }) {
  const [preset, setPreset] = useState<ScalePreset | null>(null);
  if (!ops) return <div className="hosting-card h-40 animate-pulse" aria-busy="true" />;
  const applyAgent = (v: SetupValues) => {
    if (typeof v.environment !== "string") return;
    setPreset({ targetId: v.environment, version: (preset?.version ?? 0) + 1, ...(typeof v.instances === "number" ? { instances: v.instances } : {}), ...(typeof v.cpuLimit === "number" ? { cpuLimit: v.cpuLimit } : {}), ...(typeof v.memoryLimitMb === "number" ? { memoryLimitMb: v.memoryLimitMb } : {}) });
  };
  return (
    <div className="space-y-4">
      {ops.canEdit && <SetupAssist task="hosting_scale" onApply={applyAgent} options={{ environment: ops.environments.map((e) => ({ value: e.targetId, label: `${e.environmentName} (${e.tier}), ${e.scale.instances} running` })) }} />}
      {ops.environments.map((env) => { const p = preset?.targetId === env.targetId ? preset : null; return <Fragment key={env.targetId}><ScaleCard key={`${env.targetId}:${env.scale.instances}:${env.scale.cpuLimit}:${env.scale.memoryLimitMb}:${p?.version ?? 0}`} env={env} preset={p} act={act} busy={busy} canEdit={ops.canEdit} /><AutoscaleCard key={`as:${env.targetId}:${JSON.stringify(env.autoscale ?? null)}`} env={env} act={act} busy={busy} canEdit={ops.canEdit} />{after?.(env, ops.canEdit)}</Fragment>; })}
      <p className="text-xs text-zinc-500">Each copy runs as its own container behind the environment&apos;s HTTPS proxy, which spreads requests across them and skips a copy that stops answering. A new deploy starts every copy and checks each one&apos;s health before any traffic moves, all at once or step by step with gradual rollout. Pull-request previews always run one copy.</p>
    </div>
  );
}

function ScaleCard({ env, preset, act, busy, canEdit }: { env: OpsEnv; preset?: ScalePreset | null; act: OpsAction; busy: boolean; canEdit: boolean }) {
  const [n, setN] = useState(preset?.instances ?? env.scale.instances);
  const [cpu, setCpu] = useState(preset?.cpuLimit !== undefined ? String(preset.cpuLimit) : env.scale.cpuLimit === null ? "" : String(env.scale.cpuLimit));
  const [mem, setMem] = useState(preset?.memoryLimitMb !== undefined ? String(preset.memoryLimitMb) : env.scale.memoryLimitMb === null ? "" : String(env.scale.memoryLimitMb));
  const changed = n !== env.scale.instances || cpu !== (env.scale.cpuLimit === null ? "" : String(env.scale.cpuLimit)) || mem !== (env.scale.memoryLimitMb === null ? "" : String(env.scale.memoryLimitMb));
  return (
    <Panel title={env.environmentName} note={`${env.scale.instances} ${env.scale.instances === 1 ? "copy" : "copies"} running${env.scale.cpuLimit !== null || env.scale.memoryLimitMb !== null ? ` · up to ${[env.scale.cpuLimit !== null ? `${env.scale.cpuLimit} CPU` : null, env.scale.memoryLimitMb !== null ? `${env.scale.memoryLimitMb} MB` : null].filter(Boolean).join(" and ")} each` : " · no limits"}`}>
      <div className="flex flex-wrap items-end gap-6">
        <div>
          <p className="hosting-field">Copies</p>
          <div className="mt-1.5 flex items-center gap-2">
            <button type="button" className="hosting-btn w-8 px-0" aria-label="One copy fewer" disabled={!canEdit || n <= 1} onClick={() => setN(n - 1)}>−</button>
            <output className="hosting-kpi w-8 text-center" aria-live="polite">{n}</output>
            <button type="button" className="hosting-btn w-8 px-0" aria-label="One copy more" disabled={!canEdit || n >= 10} onClick={() => setN(n + 1)}>+</button>
          </div>
        </div>
        <ul className="hosting-copies" aria-hidden>{Array.from({ length: 10 }, (_, i) => <li key={i} data-on={i < n || undefined} />)}</ul>
        <label className="hosting-field">CPU per copy<input className="hosting-input w-28" inputMode="decimal" placeholder="no limit" disabled={!canEdit} value={cpu} onChange={(e) => setCpu(e.target.value)} /></label>
        <label className="hosting-field">Memory per copy (MB)<input className="hosting-input w-36" inputMode="numeric" placeholder="no limit" disabled={!canEdit} value={mem} onChange={(e) => setMem(e.target.value)} /></label>
        {canEdit && <button type="button" className="hosting-btn hosting-btn-primary" disabled={busy || !changed} onClick={() => void act({ action: "scale", targetId: env.targetId, instances: n, cpuLimit: cpu.trim() || null, memoryLimitMb: mem.trim() || null }, `${env.environmentName} now runs ${n} ${n === 1 ? "copy" : "copies"}. The server applies it within a minute, health-checking each new copy first.`)}>Apply</button>}
      </div>
      {env.scale.memoryLimitMb !== null && <p className="mt-3 text-xs text-zinc-400">A copy that goes over its memory limit is stopped and restarted; it shows as &quot;Out of memory&quot; under Observability.</p>}
    </Panel>
  );
}

function AutoscaleCard({ env, act, busy, canEdit }: { env: OpsEnv; act: OpsAction; busy: boolean; canEdit: boolean }) {
  const a = env.autoscale ?? null;
  const str = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  const [on, setOn] = useState(Boolean(a));
  const [min, setMin] = useState(str(a?.min ?? 1));
  const [max, setMax] = useState(str(a?.max ?? Math.max(3, env.scale.instances)));
  const [cpu, setCpu] = useState(str(a ? a.cpuPercent : 70));
  const [mem, setMem] = useState(str(a?.memoryPercent));
  const [p95, setP95] = useState(str(a?.p95Ms));
  const [rpm, setRpm] = useState(str(a?.requestsPerCopy));
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const save = () => void act(on
    ? { action: "autoscale", targetId: env.targetId, on: true, min: num(min), max: num(max), cpuPercent: num(cpu), memoryPercent: num(mem), p95Ms: num(p95), requestsPerCopy: num(rpm) }
    : { action: "autoscale", targetId: env.targetId, on: false },
    on ? `${env.environmentName} now scales between ${min} and ${max} copies from its own load.` : `${env.environmentName} keeps a fixed number of copies.`);
  return (
    <Panel title={`Autoscaling · ${env.environmentName}`} note={a ? `${describeAutoscale(a)}${env.autoscaledAt ? ` · last change ${new Date(env.autoscaledAt).toLocaleString()}` : ""}` : "Off: a fixed number of copies"}>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={on} disabled={!canEdit} onChange={(e) => setOn(e.target.checked)} /> Add and remove copies from the load the server measures</label>
      {on && (
        <div className="mt-3 flex flex-wrap items-end gap-4">
          <label className="hosting-field">Fewest copies<input className="hosting-input w-20" inputMode="numeric" disabled={!canEdit} value={min} onChange={(e) => setMin(e.target.value)} /></label>
          <label className="hosting-field">Most copies<input className="hosting-input w-20" inputMode="numeric" disabled={!canEdit} value={max} onChange={(e) => setMax(e.target.value)} /></label>
          <label className="hosting-field">CPU target (%)<input className="hosting-input w-24" inputMode="numeric" placeholder="not used" disabled={!canEdit} value={cpu} onChange={(e) => setCpu(e.target.value)} /></label>
          <label className="hosting-field">Memory target (%)<input className="hosting-input w-24" inputMode="numeric" placeholder="not used" disabled={!canEdit} value={mem} onChange={(e) => setMem(e.target.value)} /></label>
          <label className="hosting-field">p95 target (ms)<input className="hosting-input w-24" inputMode="numeric" placeholder="not used" disabled={!canEdit} value={p95} onChange={(e) => setP95(e.target.value)} /></label>
          <label className="hosting-field">Requests a minute per copy<input className="hosting-input w-28" inputMode="numeric" placeholder="not used" disabled={!canEdit} value={rpm} onChange={(e) => setRpm(e.target.value)} /></label>
        </div>
      )}
      {canEdit && <button type="button" className="hosting-btn hosting-btn-primary mt-3" disabled={busy} onClick={save}>Save autoscaling</button>}
      <p className="mt-3 text-xs text-zinc-400">V19 adds copies after 3 minutes over a target and removes one at a time after 10 quiet minutes. It never changes copies during a deploy or gradual rollout, or for an app with a persistent disk. Memory targets need a memory limit per copy.</p>
    </Panel>
  );
}

// ---------- Jobs ----------
type JobDraft = { name: string; schedule: string; command: string };
export function JobsTab({ ops, act, busy }: { ops: Ops | null; act: OpsAction; busy: boolean }) {
  const [draft, setDraft] = useState<JobDraft[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (!ops) return <div className="hosting-card h-40 animate-pulse" aria-busy="true" />;
  const jobs = draft ?? ops.jobs.map(({ name, schedule, command }) => ({ name, schedule, command }));
  const editing = draft !== null;
  const placed = ops.environments.find((e) => e.runJobs) ?? null;
  const set = (i: number, patch: Partial<JobDraft>) => setDraft(jobs.map((j, k) => (k === i ? { ...j, ...patch } : j)));
  const applyAgent = (v: SetupValues) => {
    const merged = [...jobs];
    for (const r of rowsOf(v.jobs)) {
      const job = { name: str(r.name), schedule: str(r.schedule), command: str(r.command) };
      const at = merged.findIndex((j) => j.name === job.name);
      if (at >= 0) merged[at] = job; else merged.push(job);
    }
    setDraft(merged.slice(0, 10));
  };
  return (
    <div className="space-y-4">
      {ops.canEdit && <SetupAssist task="hosting_jobs" onApply={applyAgent} />}
      <Panel title="Scheduled jobs" note="Commands that run in a fresh container of the app's current version, with the same variables and secrets, on a schedule (UTC) or on demand. Each run has up to 15 minutes."
        actions={ops.canEdit && !editing ? <button type="button" className="hosting-btn" onClick={() => setDraft(jobs.length ? jobs : [{ name: "", schedule: "0 3 * * *", command: "" }])}>{jobs.length ? "Edit jobs" : "Add a job"}</button> : null}>
        {editing ? (
          <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if ((await act({ action: "jobs", jobs: jobs.filter((j) => j.name || j.command) }, "Jobs saved.")).ok) setDraft(null); }}>
            {jobs.map((j, i) => (
              <div key={i} className="hosting-raised grid gap-3 p-3 sm:grid-cols-[10rem_11rem_1fr_auto]">
                <label className="hosting-field">Name<input className="hosting-input hosting-mono" value={j.name} placeholder="nightly-report" onChange={(e) => set(i, { name: e.target.value.toLowerCase() })} /></label>
                <label className="hosting-field">Schedule<input className="hosting-input hosting-mono" value={j.schedule} placeholder="*/15 * * * *" onChange={(e) => set(i, { schedule: e.target.value })} /><span className="mt-1 block text-[12px] text-zinc-500">{describeCron(j.schedule)}</span></label>
                <label className="hosting-field">Command<input className="hosting-input hosting-mono" value={j.command} placeholder="node scripts/report.js" onChange={(e) => set(i, { command: e.target.value })} /></label>
                <button type="button" className="hosting-btn hosting-btn-quiet self-center text-xs" onClick={() => setDraft(jobs.filter((_, k) => k !== i))} aria-label={`Remove job ${j.name || i + 1}`}>Remove</button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="hosting-btn" disabled={jobs.length >= 10} onClick={() => setDraft([...jobs, { name: "", schedule: "0 * * * *", command: "" }])}>Add another</button>
              <button type="submit" className="hosting-btn hosting-btn-primary" disabled={busy}>Save jobs</button>
              <button type="button" className="hosting-btn hosting-btn-quiet" onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </form>
        ) : jobs.length === 0 ? <p className="cockpit-empty-line">No jobs yet. Add database cleanups, reports or cache warmers.</p> : (
          <ul className="divide-y divide-white/[0.07]">
            {ops.jobs.map((j) => {
              const last = ops.jobRuns.find((r) => r.name === j.name);
              return (
                <li key={j.name} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="hosting-mono text-zinc-100">{j.name}</p>
                    <p className="text-xs text-zinc-400">{j.describe} · <span className="hosting-mono">{j.command}</span></p>
                  </div>
                  <span className="ml-auto flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                    {last && <StatusPill label={`${RUN[last.status]?.label ?? last.status} ${timeAgo(last.finishedAt ?? last.startedAt ?? last.createdAt)}`} tone={RUN[last.status]?.tone ?? "idle"} live={last.status === "running"} />}
                    {j.missedAt && <StatusPill label={`Did not start at ${new Date(j.missedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`} tone="warn" />}
                    {j.nextRunAt && <span>next {new Date(j.nextRunAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>}
                    <button type="button" className="hosting-btn text-xs" disabled={busy || !placed} onClick={() => void act({ action: "run_job", name: j.name }, `Job ${j.name} will start within a few seconds.`)}>Run now</button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <Panel title="Where jobs run" note="Jobs run in one environment only, so a schedule never fires twice.">
        <div className="hosting-segment" role="group" aria-label="Environment that runs jobs">
          <button type="button" aria-pressed={!placed} disabled={!ops.canEdit || busy} onClick={() => void act({ action: "run_jobs", targetId: null }, "Scheduled jobs paused.")}>Paused</button>
          {ops.environments.map((e) => <button key={e.targetId} type="button" aria-pressed={e.runJobs} disabled={!ops.canEdit || busy} onClick={() => void act({ action: "run_jobs", targetId: e.targetId }, `Jobs now run in ${e.environmentName}.`)}>{e.environmentName}</button>)}
        </div>
      </Panel>
      <OneOffPanel ops={ops} act={act} busy={busy} />
      <Panel title="Recent runs">
        {ops.jobRuns.length === 0 ? <p className="cockpit-empty-line">No runs yet.</p> : (
          <ul className="divide-y divide-white/[0.07]">
            {ops.jobRuns.map((r) => { const s = RUN[r.status] ?? { label: r.status, tone: "idle" as Tone }; const d = durationLabel(r.startedAt, r.finishedAt); return (
              <li key={r.id} className="py-2 text-sm">
                <button type="button" className="flex w-full flex-wrap items-center gap-3 text-left" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                  <StatusPill label={s.label} tone={s.tone} live={r.status === "running"} />
                  <span className="hosting-mono text-zinc-100">{r.name}</span>
                  <span className="text-xs text-zinc-400">{r.trigger === "one_off" ? `one-off: ${r.command ?? ""}` : r.trigger === "manual" ? "run by hand" : "on schedule"}{r.exitCode !== null ? ` · exit ${r.exitCode}` : ""}{d ? ` · ${d}` : ""}</span>
                  <span className="ml-auto text-xs text-zinc-500">{timeAgo(r.startedAt ?? r.createdAt)}</span>
                </button>
                {open === r.id && <pre className="hosting-terminal hosting-mono mt-2 max-h-72 overflow-auto p-3 text-xs text-zinc-200">{r.logTail || "No output."}</pre>}
              </li>
            ); })}
          </ul>
        )}
      </Panel>
    </div>
  );
}

// ---------- One-off commands ----------
function OneOffPanel({ ops, act, busy }: { ops: Ops; act: OpsAction; busy: boolean }) {
  const [targetId, setTargetId] = useState(ops.environments[0]?.targetId ?? "");
  const [command, setCommand] = useState("");
  const env = ops.environments.find((e) => e.targetId === targetId);
  return (
    <Panel title="Run a command once" note="Runs in a fresh container of the live version, with its variables and network, then stops. Recorded in Activity.">
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (!command.trim() || !targetId) return; void act({ action: "run_one_off", targetId, command }, `The command will start in ${env?.environmentName ?? "that environment"} within a few seconds.`).then(() => setCommand("")); }}>
        <div className="hosting-segment" role="group" aria-label="Environment to run in">
          {ops.environments.map((e) => <button key={e.targetId} type="button" aria-pressed={e.targetId === targetId} onClick={() => setTargetId(e.targetId)}>{e.environmentName}</button>)}
        </div>
        <label className="hosting-field">Command<textarea className="hosting-input hosting-mono" rows={2} maxLength={2000} value={command} placeholder="npx prisma migrate deploy" onChange={(e) => setCommand(e.target.value)} /></label>
        <div><button type="submit" className="hosting-btn hosting-btn-primary" disabled={busy || !command.trim() || !targetId}>Run once</button></div>
      </form>
    </Panel>
  );
}

// ---------- Wait for checks (Git auto-deploy) ----------
const GATE_TONE: Record<string, Tone> = { waiting: "busy", deployed: "ok", held: "bad", gave_up: "bad", refused: "warn" };
function CheckGate({ env, canEdit, act, busy }: { env: OpsEnv; canEdit: boolean; act: OpsAction; busy: boolean }) {
  const a = env.autoDeploy;
  if (!a) return null;
  const c = a.checks;
  return (
    <div className="hosting-check-gate mt-2">
      <label className="flex items-center gap-2 text-sm text-zinc-200">
        <input type="checkbox" checked={a.waitChecks} disabled={!canEdit || busy}
          onChange={(e) => void act({ action: "auto_deploy_wait_checks", targetId: env.targetId, on: e.currentTarget.checked }, e.currentTarget.checked ? `Pushes to ${a.branch} now wait for their checks before deploying to ${env.environmentName}.` : `Pushes to ${a.branch} deploy to ${env.environmentName} right away again.`)} />
        Wait for checks to pass
      </label>
      <p className="mt-1 text-xs text-zinc-400">{a.waitChecks ? "A push deploys only once every GitHub check on its commit passes. A failed check means no deploy; a newer push replaces a waiting one." : "Every push deploys right away, even if its tests later fail."}</p>
      {a.waitChecks && c && (
        <p className="hosting-check-gate-line mt-2 text-xs" role="status">
          <StatusDot tone={GATE_TONE[c.state] ?? "idle"} live={c.state === "waiting"} />
          <span className="text-zinc-200">{c.note}</span>
          {c.at && <span className="text-zinc-500"> · {timeAgo(c.at)}</span>}
        </p>
      )}
    </div>
  );
}

// ---------- Private network (Settings) ----------
export function PrivateNetworkPanel({ slug, port }: { slug: string; port: number }) {
  const url = privateUrl(slug, port);
  if (!url) return null;
  return (
    <Panel title="Private network" note="How the app's other services reach this one without going through the internet.">
      <div data-fix="private_network">
        <p className="text-sm text-zinc-300">Inside each environment, other apps on the same server reach this one at <span className="hosting-mono">{url}</span> (also in <span className="hosting-mono">V19_PRIVATE_HOST</span>).</p>
        <p className="mt-1 text-xs text-zinc-400">Each environment has its own network, so the same address works in staging and production and staging can never reach production. Previews, folder deploys and release copies are on a separate network and reach no release and no database. Several copies share the name, so connections spread across them. Apps on different servers use their public addresses. Applies from each environment&apos;s next deploy (servers need agent 0.28.0).</p>
      </div>
    </Panel>
  );
}

// ---------- Background worker (Settings) ----------
export function WorkerPanel({ ops, act, busy }: { ops: Ops | null; act: OpsAction; busy: boolean }) {
  const worker = ops?.routing?.worker ?? null;
  if (!ops) return null;
  const toggle = () => void act({ action: "worker", on: !worker }, worker ? "Saved. The next deploy of each environment answers on its addresses again." : "Saved. The next deploy of each environment runs without a web address.");
  return (
    <Panel title="Background worker" note="For apps that don't serve web pages: queue consumers, bots, schedulers that keep a connection open." actions={ops.canEdit ? <button type="button" className="hosting-btn" disabled={busy} onClick={toggle}>{worker ? "Make it a web service" : "Run as a background worker"}</button> : undefined}>
      <div data-fix="worker">
        <p className="text-sm text-zinc-300">This app runs as a {describeWorker(worker)}.</p>
        <p className="mt-1 text-xs text-zinc-400">A worker gets no address and nothing reaches it from outside. A release is healthy once every copy keeps running for 15 seconds without exiting or restarting; after that the server checks that the copies are still running. Several copies share the work. Variables, secrets, databases, the disk and jobs work as usual. Previews, folder deploys, release copies, custom domains and gradual rollouts need an address or split traffic, so a worker has none of them.</p>
        {worker && <p className="mt-1 text-xs text-zinc-400">A worker since {new Date(worker.since).toLocaleString()}.</p>}
      </div>
    </Panel>
  );
}

// ---------- Pre-deploy command (Settings) ----------
export function PreDeployPanel({ ops, act, busy }: { ops: Ops | null; act: OpsAction; busy: boolean }) {
  const saved = ops?.routing?.preDeploy ?? null;
  const [form, setForm] = useState<{ command: string; minutes: string } | null>(null);
  if (!ops) return null;
  const check = form ? validatePreDeploy({ command: form.command, timeoutMinutes: form.minutes.trim() ? Number(form.minutes) : null }) : null;
  return (
    <Panel title="Pre-deploy command" note="Runs once before each release takes traffic, in a throwaway copy of the new version with the same variables and secrets. Use it for database migrations. With an Automatic build, preDeployCommand in v19.json sets it per commit and wins over this setting (null runs none for that commit)." actions={ops.canEdit && !form ? <button type="button" className="hosting-btn" onClick={() => setForm({ command: saved?.command ?? "", minutes: String(saved?.timeoutMinutes ?? DEFAULT_PRE_DEPLOY_MINUTES) })}>{saved ? "Edit" : "Add a command"}</button> : undefined}>
      <div data-fix="pre_deploy">
        <p className="text-sm text-zinc-300">This app {describePreDeploy(saved)}.</p>
        <p className="mt-1 text-xs text-zinc-400">If it exits with anything but 0, or runs past its time, the new version doesn&apos;t start and the live one keeps serving; what it changed before stopping stays changed. Releases to environments, rollbacks and gradual rollouts run it; previews and folder uploads never do. A server restart while it runs starts the release again, so the command should be safe to repeat (migration tools are).</p>
        {form && (
          <form className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]" onSubmit={(e) => { e.preventDefault(); if (check?.ok) void act({ action: "pre_deploy", command: check.value?.command ?? "", timeoutMinutes: check.value?.timeoutMinutes ?? null }, check.value ? "Saved. The next release runs it before it starts." : "Pre-deploy command removed.").then((r) => { if (r.ok) setForm(null); }); }}>
            <label className="text-xs text-zinc-400">Command (empty removes it)
              <input id="pre-deploy-command" className="hosting-input hosting-mono" disabled={busy} maxLength={MAX_PRE_DEPLOY_LENGTH} value={form.command} placeholder="npx prisma migrate deploy" onChange={(e) => setForm({ ...form, command: e.target.value })} />
            </label>
            <label className="text-xs text-zinc-400">Time limit (minutes)
              <input id="pre-deploy-minutes" type="number" min={1} max={MAX_PRE_DEPLOY_MINUTES} className="hosting-input w-28" disabled={busy || !form.command.trim()} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} />
            </label>
            <p className="text-xs text-zinc-400 sm:col-span-2">It runs with <span className="hosting-mono">sh -c</span> in the app&apos;s folder of the new image, so it can use anything the build installed. Up to {MAX_PRE_DEPLOY_MINUTES} minutes.</p>
            {check && !check.ok && <p className="text-xs text-amber-200 sm:col-span-2" role="alert">{errorText(check.error)}</p>}
            <div className="flex gap-2 sm:col-span-2">
              <button type="submit" className="hosting-btn" disabled={busy || !check?.ok}>Save</button>
              <button type="button" className="hosting-btn hosting-btn-quiet" disabled={busy} onClick={() => setForm(null)}>Cancel</button>
            </div>
          </form>
        )}
      </div>
    </Panel>
  );
}

export function DiskPanel({ ops, act, busy, appName }: { ops: Ops | null; act: OpsAction; busy: boolean; appName: string }) {
  const stored = ops?.routing?.disk ?? null;
  const saved = stored ? { mountPath: stored.mountPath, backups: stored.backups ?? DEFAULT_DISK_BACKUPS } : null;
  const [path, setPath] = useState<string | null>(null);
  const [plan, setPlan] = useState<DiskBackups>(DEFAULT_DISK_BACKUPS);
  const [confirm, setConfirm] = useState<string | null>(null);
  if (!ops) return null;
  const check = path !== null && path.trim() ? checkMountPath(path) : null;
  const blocked = ops.environments.filter((e) => e.scale.instances > 1 || (e.gradualRollout?.steps.length ?? 0) > 0).map((e) => e.environmentName);
  const deleting = ops.routing?.diskDeleteRequestedAt ?? null;
  const planValid = Number.isInteger(plan.hourUtc) && plan.hourUtc >= 0 && plan.hourUtc <= 23 && Number.isInteger(plan.keep) && plan.keep >= 1 && plan.keep <= MAX_DISK_BACKUPS_KEPT;
  return (
    <Panel title="Persistent disk" note="A folder whose files survive deploys, restarts and rollbacks: uploads, a SQLite database, caches. Each environment gets its own." actions={ops.canEdit && path === null ? <button type="button" className="hosting-btn" onClick={() => { setPath(saved?.mountPath ?? "/data"); setPlan(saved?.backups ?? DEFAULT_DISK_BACKUPS); }}>{saved ? "Edit" : "Add a disk"}</button> : undefined}>
      <div data-fix="disk">
        <p className="text-sm text-zinc-300">This app {describeDisk(saved)}.</p>
        <p className="mt-1 text-xs text-zinc-400">Releases, the pre-deploy command and jobs see the disk; previews and folder uploads never do. With a disk an environment runs one copy and deploys all at once: the current version stops, the new one starts on the same files, and if it fails its health check the previous version starts again.</p>
        {saved && <p className="mt-1 text-xs text-zinc-400">Backups are compressed copies of the folder kept on the same server, so they help after a bad deploy or a deleted file, not if the server itself is lost. They are taken while the app runs: keep a SQLite database&apos;s own backup too (for example from a job).</p>}
        {deleting && !saved && <p className="mt-2 text-xs text-zinc-300">Files and their backups deleted on request ({new Date(deleting).toLocaleString()}). Each server removes them once no copy uses them.</p>}
        {path !== null && (
          <form className="mt-3 grid gap-3" onSubmit={(e) => { e.preventDefault(); const mountPath = path.trim() && check?.ok ? check.value : ""; if (path.trim() && (!check?.ok || !planValid)) return; void act({ action: "disk", mountPath, ...(mountPath ? { backupsEnabled: plan.enabled, backupHourUtc: plan.hourUtc, backupKeep: plan.keep } : {}) }, mountPath ? `Saved. The next deploy of each environment mounts it at ${mountPath}.` : "Disk switched off. The files and backups stay on the server until you delete them.").then((r) => { if (r.ok) setPath(null); }); }}>
            <label className="text-xs text-zinc-400">Folder inside the app (empty switches the disk off and keeps the files)
              <input id="disk-mount-path" className="hosting-input hosting-mono" disabled={busy} maxLength={MAX_MOUNT_PATH_LENGTH} value={path} placeholder="/data" onChange={(e) => setPath(e.target.value)} />
            </label>
            <p className="text-xs text-zinc-400">Pick a folder your image doesn&apos;t ship files in: whatever the image has there is hidden by the disk.</p>
            {path.trim() && (
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="flex items-center gap-2 text-sm text-zinc-200"><input id="disk-backups-enabled" type="checkbox" disabled={busy} checked={plan.enabled} onChange={(e) => setPlan({ ...plan, enabled: e.target.checked })} />Daily backups</label>
                <label className="hosting-field">Hour (UTC)<input id="disk-backup-hour" type="number" min={0} max={23} className="hosting-input" disabled={busy || !plan.enabled} value={plan.hourUtc} onChange={(e) => setPlan({ ...plan, hourUtc: Number(e.target.value) })} /></label>
                <label className="hosting-field">Backups to keep<input id="disk-backup-keep" type="number" min={1} max={MAX_DISK_BACKUPS_KEPT} className="hosting-input" disabled={busy} value={plan.keep} onChange={(e) => setPlan({ ...plan, keep: Number(e.target.value) })} /></label>
              </div>
            )}
            {path.trim() && !saved && blocked.length > 0 && <p className="text-xs text-amber-200" role="alert">{blocked.join(", ")} {blocked.length === 1 ? "runs" : "run"} more than one copy or rolls out gradually. Set one copy and all-at-once releases in Scaling first.</p>}
            {check && !check.ok && <p className="text-xs text-amber-200" role="alert">{errorText(check.error)}</p>}
            {path.trim() && !planValid && <p className="text-xs text-amber-200" role="alert">The hour is 0 to 23 and between 1 and {MAX_DISK_BACKUPS_KEPT} backups are kept.</p>}
            <div className="flex gap-2">
              <button type="submit" className="hosting-btn" disabled={busy || (Boolean(path.trim()) && (!check?.ok || !planValid))}>Save</button>
              <button type="button" className="hosting-btn hosting-btn-quiet" disabled={busy} onClick={() => setPath(null)}>Cancel</button>
            </div>
          </form>
        )}
        {saved && ops.diskBackups && <DiskBackupList ops={ops} act={act} busy={busy} />}
        {ops.canEdit && !saved && path === null && (confirm === null ? (
          <button type="button" className="hosting-btn hosting-btn-quiet mt-3 text-xs" disabled={busy} onClick={() => setConfirm("")}>Delete the disk&apos;s files…</button>
        ) : (
          <form className="mt-3 grid gap-2" onSubmit={(e) => { e.preventDefault(); void act({ action: "disk_delete", confirm }, "Deleting the files and their backups. Each server removes them once no copy uses them.").then((r) => { if (r.ok) setConfirm(null); }); }}>
            <label className="text-xs text-zinc-400">This deletes the files and backups of every environment and can&apos;t be undone. Type <span className="hosting-mono">{appName}</span> to confirm.
              <input id="disk-delete-confirm" className="hosting-input hosting-mono" disabled={busy} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </label>
            <div className="flex gap-2">
              <button type="submit" className="hosting-btn" disabled={busy || confirm.trim() !== appName}>Delete the files</button>
              <button type="button" className="hosting-btn hosting-btn-quiet" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
            </div>
          </form>
        ))}
      </div>
    </Panel>
  );
}

/** Each environment's disk backups: when the last one ran, Back up now, and Restore per backup. */
function DiskBackupList({ ops, act, busy }: { ops: Ops; act: OpsAction; busy: boolean }) {
  return (
    <ul className="mt-3 grid gap-3" data-fix="disk-backups">
      {ops.environments.map((env) => {
        const b = ops.diskBackups?.find((x) => x.targetId === env.targetId);
        if (!b) return null;
        return (
          <li key={env.targetId} className="hosting-raised p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-zinc-100">{env.environmentName}</span>
              <StatusDot tone={b.lastBackupError ? "warn" : b.lastBackupAt ? "ok" : "idle"} />
              <span className="text-xs text-zinc-400">
                {!b.known ? "Backups start once the server has this environment's disk (after its next deploy)." : b.lastBackupAt ? `Last backup ${timeAgo(b.lastBackupAt)}` : "No backup yet"}
                {b.lastBackupError && <span className="text-amber-200"> · last attempt failed: {b.lastBackupError}</span>}
                {b.restoring && <span className="text-amber-200"> · restoring {b.restoring}…</span>}
                {b.lastRestoreError && !b.restoring && <span className="text-amber-200"> · restore failed: {b.lastRestoreError}</span>}
                {b.lastRestoreAt && !b.restoring && !b.lastRestoreError && <span> · restored {timeAgo(b.lastRestoreAt)}</span>}
              </span>
              {ops.canEdit && b.known && <button type="button" className="hosting-btn ml-auto text-xs" disabled={busy || b.backupRequested} onClick={() => void act({ action: "disk_backup", targetId: env.targetId }, `Backup of ${env.environmentName} asked for. It starts at the server's next check.`)}>{b.backupRequested ? "Backing up…" : "Back up now"}</button>}
            </div>
            {b.backups.length > 0 && (
              <table className="hosting-table mt-2">
                <thead><tr><th scope="col">Backup</th><th scope="col" className="num">Size</th><th scope="col">Taken</th><th scope="col"><span className="sr-only">Restore</span></th></tr></thead>
                <tbody>
                  {b.backups.map((f) => (
                    <tr key={f.file}>
                      <td className="hosting-mono">{f.file}</td><td className="num">{bytesLabel(f.sizeBytes)}</td><td>{timeAgo(f.at)}</td>
                      <td className="text-right">{ops.canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy || Boolean(b.restoring)} onClick={() => { if (window.confirm(`Restore the disk of ${env.environmentName} from ${f.file}? The app stops while it runs; its current files are backed up first, then replaced.`)) void act({ action: "disk_restore", targetId: env.targetId, file: f.file }, "Restore asked for. The app stops for the time it takes and starts again on the restored files."); }}>Restore</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------- Automation (Settings) ----------
export function AutomationPanel({ ops, act, busy }: { ops: Ops | null; act: OpsAction; busy: boolean }) {
  const [branch, setBranch] = useState<Record<string, string>>({});
  const [hookUrl, setHookUrl] = useState<{ targetId: string; url: string } | null>(null);
  if (!ops) return null;
  return (
    <Panel title="Git and deploy hooks" note="Deploys started this way pass every rule of the environment (approvals, freezes, checks, change tickets) and act as the member who turned them on, whose role is checked again each time.">
      <ul className="space-y-3">
        {ops.environments.map((env) => {
          const b = branch[env.targetId] ?? env.autoDeploy?.branch ?? env.deployHook?.branch ?? "main";
          return (
            <li key={env.targetId} className="hosting-raised p-4">
              <p className="text-sm font-medium text-zinc-100">{env.environmentName}</p>
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                <div>
                  <p className="hosting-eyebrow">Git auto-deploy</p>
                  {env.autoDeploy ? (
                    <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm"><StatusPill label={`On · ${env.autoDeploy.branch}`} tone="ok" /><span className="text-xs text-zinc-400">as {env.autoDeploy.actsAs ?? "nobody"}</span>
                      {ops.canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => void act({ action: "auto_deploy", targetId: env.targetId, branch: null }, `Auto-deploy to ${env.environmentName} turned off.`)}>Turn off</button>}</p>
                  ) : <p className="mt-1.5 text-sm text-zinc-400">Off. Turn it on to deploy every push to a branch.</p>}
                  {env.autoDeploy && <CheckGate env={env} canEdit={ops.canEdit} act={act} busy={busy} />}
                  {ops.canEdit && !env.autoDeploy && (
                    <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void act({ action: "auto_deploy", targetId: env.targetId, branch: b }, `Every push to ${b} now deploys to ${env.environmentName}.`); }}>
                      <input className="hosting-input hosting-input-inline hosting-mono w-40" aria-label={`Branch that deploys to ${env.environmentName}`} value={b} onChange={(e) => setBranch({ ...branch, [env.targetId]: e.target.value })} />
                      <button type="submit" className="hosting-btn" disabled={busy || !b.trim()}>Turn on</button>
                    </form>
                  )}
                </div>
                <div>
                  <p className="hosting-eyebrow">Deploy hook</p>
                  {env.deployHook ? <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm"><StatusPill label={`Active · ${env.deployHook.branch ?? ""}`} tone="ok" /><span className="text-xs text-zinc-400">as {env.deployHook.actsAs ?? "nobody"}</span></p> : <p className="mt-1.5 text-sm text-zinc-400">A secret URL that deploys this environment when called, for CMS publishes or other tools.</p>}
                  {ops.canEdit && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className="hosting-btn" disabled={busy || !b.trim()} onClick={async () => { const r = await act({ action: "deploy_hook_create", targetId: env.targetId, branch: b }, env.deployHook ? "New hook URL created; the old one stopped working." : "Deploy hook created."); if (r.ok && typeof r.data?.url === "string") setHookUrl({ targetId: env.targetId, url: r.data.url }); }}>{env.deployHook ? "Replace URL" : `Create hook for ${b}`}</button>
                      {env.deployHook && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => { if (window.confirm("Delete this deploy hook? Anything calling it stops deploying.")) void act({ action: "deploy_hook_delete", targetId: env.targetId }, "Deploy hook deleted."); }}>Delete</button>}
                    </div>
                  )}
                  {hookUrl?.targetId === env.targetId && (
                    <div className="mt-3 rounded-lg border border-white/10 bg-white/4 p-3 text-xs text-amber-100">
                      <p>Copy it now; V19 keeps only a fingerprint and can&apos;t show it again. Call it with <span className="hosting-mono">curl -X POST</span>.</p>
                      <div className="mt-2 flex gap-2"><input readOnly className="hosting-input hosting-mono mt-0" value={hookUrl.url} aria-label="Deploy hook URL" onFocus={(e) => e.currentTarget.select()} /><button type="button" className="hosting-btn" onClick={() => void navigator.clipboard?.writeText(hookUrl.url)}>Copy</button></div>
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <BuildFiltersForm saved={ops.routing?.buildFilters ?? NO_BUILD_FILTERS} canEdit={ops.canEdit} act={act} busy={busy} />
    </Panel>
  );
}

const filterLines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);
function BuildFiltersForm({ saved, canEdit, act, busy }: { saved: BuildFilters; canEdit: boolean; act: OpsAction; busy: boolean }) {
  const [form, setForm] = useState<{ include: string; ignore: string } | null>(null);
  const check = form ? validateBuildFilters({ include: filterLines(form.include), ignore: filterLines(form.ignore) }) : null;
  return (
    <div className="hosting-raised mt-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="hosting-eyebrow">Which pushes build</p>
        {canEdit && !form && <button type="button" className="hosting-btn" onClick={() => setForm({ include: saved.include.join("\n"), ignore: saved.ignore.join("\n") })}>Edit</button>}
      </div>
      <p className="mt-1.5 text-sm text-zinc-300">This app {describeBuildFilters(saved)}.</p>
      <p className="mt-1 text-xs text-zinc-400">Applies to Git auto-deploy and branch previews. A commit message with <span className="hosting-mono">[skip deploy]</span> or <span className="hosting-mono">[v19 skip]</span> never builds. When GitHub doesn&apos;t list every changed file (a forced or very large push, a new branch) V19 builds anyway. Pull request previews, deploy hooks and deploys you start always build.</p>
      {form && (
        <form className="mt-3 grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (check?.ok) void act({ action: "build_filters", include: check.value.include, ignore: check.value.ignore }, "Saved. The next push follows these paths.").then((r) => { if (r.ok) setForm(null); }); }}>
          <label className="text-xs text-zinc-400">Watched paths, one per line (empty: the root directory decides)
            <textarea id="build-filter-include" className="hosting-input hosting-mono h-28" disabled={busy} value={form.include} placeholder={"apps/web/**\npackages/ui"} onChange={(e) => setForm({ ...form, include: e.target.value })} />
          </label>
          <label className="text-xs text-zinc-400">Ignored paths, one per line
            <textarea id="build-filter-ignore" className="hosting-input hosting-mono h-28" disabled={busy} value={form.ignore} placeholder={"docs/**\n**/*.md"} onChange={(e) => setForm({ ...form, ignore: e.target.value })} />
          </label>
          <p className="text-xs text-zinc-400 md:col-span-2"><span className="hosting-mono">*</span> is anything inside one folder, <span className="hosting-mono">**</span> any number of folders; a plain folder name covers everything in it. Up to 20 of each.</p>
          {check && !check.ok && <p className="text-xs text-amber-200 md:col-span-2" role="alert">{errorText(check.error)}</p>}
          <div className="flex gap-2 md:col-span-2">
            <button type="submit" className="hosting-btn" disabled={busy || !check?.ok}>Save</button>
            <button type="button" className="hosting-btn hosting-btn-quiet" disabled={busy} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}

// ---------- App variables (Environment tab) ----------
type Row = { scope: string; key: string; value: string };
export function AppVariablesPanel({ ops, act, busy, environments, shared = [] }: { ops: Ops | null; act: OpsAction; busy: boolean; environments: Array<{ environmentId: string; environmentName: string }>; shared?: Array<{ key: string; scope: string }> }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [pasting, setPasting] = useState(false);
  if (!ops) return null;
  const saved: Row[] = Object.entries(ops.variables).flatMap(([scope, m]) => Object.entries(m).map(([key, value]) => ({ scope, key, value })));
  const list = rows ?? saved;
  const scopeName = (s: string) => scopeLabel(s, (id) => environments.find((e) => e.environmentId === id)?.environmentName ?? null);
  const set = (i: number, patch: Partial<Row>) => setRows(list.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const applyAgent = (v: SetupValues) => {
    const merged = list.filter((r) => r.key.trim());
    for (const r of rowsOf(v.variables)) {
      const row = { scope: str(r.scope, "*"), key: str(r.key), value: str(r.value) };
      const at = merged.findIndex((x) => x.scope === row.scope && x.key === row.key);
      if (at >= 0) merged[at] = row; else merged.push(row);
    }
    setRows(merged);
  };
  const save = async () => {
    const variables: Record<string, Record<string, string>> = {};
    for (const r of list) { if (!r.key.trim()) continue; (variables[r.scope] ??= {})[r.key.trim()] = r.value; }
    if ((await act({ action: "variables", variables }, "Variables saved. They apply from the next deploy.")).ok) setRows(null);
  };
  return (
    <Panel title="App variables" note="Plain values for this app (never secrets). They override the environment's variables with the same name; a value for one environment overrides one for all. Previews start from the first environment's values; one for all previews overrides those, and one for a branch overrides that for pull requests from it. PORT and V19_* are set by V19."
      actions={ops.canEdit && rows === null && !pasting ? <div className="flex gap-2"><button type="button" className="hosting-btn" onClick={() => setPasting(true)}>Paste .env</button><button type="button" className="hosting-btn" onClick={() => setRows(saved.length ? saved : [{ scope: "*", key: "", value: "" }])}>Edit</button></div> : null}>
      {pasting && rows === null && <EnvPaste variables={ops.variables} environments={environments} busy={busy} act={act} onDone={() => setPasting(false)} />}
      {ops.canEdit && !pasting && <SetupAssist task="hosting_variables" className="mb-3" onApply={applyAgent} options={{ "variables.scope": [{ value: "*", label: "All environments" }, ...environments.map((e) => ({ value: e.environmentId, label: e.environmentName })), { value: PREVIEW_SCOPE, label: "All previews" }] }} />}
      {shared.length > 0 && rows === null && (
        <p className="mb-3 text-xs text-zinc-400">
          Also gets {shared.length} shared {shared.length === 1 ? "variable" : "variables"} from <a className="hosting-link" href="/control/hosting#shared-variables">Hosting → Shared variables</a>: {shared.map((s) => `${s.key} (${scopeName(s.scope).toLowerCase()})`).join(", ")}. A variable set here with the same name wins.
        </p>
      )}
      {rows === null ? (saved.length === 0 ? <p className="text-sm text-zinc-500">None yet.</p> : (
        <table className="hosting-table"><thead><tr><th scope="col">Name</th><th scope="col">Value</th><th scope="col">Applies to</th></tr></thead>
          <tbody>{saved.map((r) => <tr key={`${r.scope}:${r.key}`}><td className="hosting-mono">{r.key}</td><td className="hosting-mono max-w-[24rem] truncate">{r.value}</td><td className="text-zinc-400">{scopeName(r.scope)}</td></tr>)}</tbody></table>
      )) : (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          {list.map((r, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_minmax(11rem,auto)_auto]">
              <input className="hosting-input hosting-mono mt-0" aria-label="Name" placeholder="API_URL" value={r.key} onChange={(e) => set(i, { key: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_") })} />
              <input className="hosting-input hosting-mono mt-0" aria-label="Value" placeholder="https://api.example.com" value={r.value} onChange={(e) => set(i, { value: e.target.value })} />
              <ScopePicker scope={r.scope} environments={environments} onChange={(scope) => set(i, { scope })} />
              <button type="button" className="hosting-btn hosting-btn-quiet text-xs" onClick={() => setRows(list.filter((_, k) => k !== i))} aria-label={`Remove ${r.key || "row"}`}>Remove</button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className="hosting-btn" onClick={() => setRows([...list, { scope: "*", key: "", value: "" }])}>Add variable</button>
            <button type="submit" className="hosting-btn hosting-btn-primary" disabled={busy}>Save variables</button>
            <button type="button" className="hosting-btn hosting-btn-quiet" onClick={() => setRows(null)}>Cancel</button>
          </div>
        </form>
      )}
    </Panel>
  );
}

const BRANCH_PREFIX = `${PREVIEW_SCOPE}:`;
/** Where a variable applies: all environments, one environment, all previews, or previews of one branch (typed). */
function ScopePicker({ scope, environments, onChange, className = "hosting-input mt-0" }: { scope: string; environments: Array<{ environmentId: string; environmentName: string }>; onChange: (scope: string) => void; className?: string }) {
  const branch = scope.startsWith(BRANCH_PREFIX);
  return (
    <span className="flex gap-2">
      <select className={className} aria-label="Applies to" value={branch ? BRANCH_PREFIX : scope} onChange={(e) => onChange(e.target.value)}>
        <option value="*">All environments</option>
        {environments.map((env) => <option key={env.environmentId} value={env.environmentId}>{env.environmentName}</option>)}
        <option value={PREVIEW_SCOPE}>All previews</option>
        <option value={BRANCH_PREFIX}>Previews of a branch…</option>
      </select>
      {branch && <input className={`${className} hosting-mono`} aria-label="Branch" placeholder="feature/checkout" value={scope.slice(BRANCH_PREFIX.length)} onChange={(e) => onChange(BRANCH_PREFIX + e.target.value.trim())} />}
    </span>
  );
}

const CHANGE_LABEL = { new: "New", changed: "Changes", same: "Already set" } as const;

/** Paste a .env file: see what saving would add or change before anything is saved. */
function EnvPaste({ variables, environments, busy, act, onDone }: { variables: Record<string, Record<string, string>>; environments: Array<{ environmentId: string; environmentName: string }>; busy: boolean; act: OpsAction; onDone: () => void }) {
  const [text, setText] = useState("");
  const [scope, setScope] = useState("*");
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const scopeName = scopeLabel(scope, (id) => environments.find((e) => e.environmentId === id)?.environmentName ?? null);
  const parsed = parseEnvPaste(text);
  const plan = planPaste(parsed, variables[scope] ?? {}, { keepPlain: keep, limit: MAX_VARIABLES_PER_SCOPE, scopeName });
  const saving = plan.counts.new + plan.counts.changed;
  const toggle = (key: string) => { const next = new Set(keep); if (next.has(key)) next.delete(key); else next.add(key); setKeep(next); };
  const save = async () => {
    if (!plan.merged || !saving) return;
    const next = { ...variables, [scope]: plan.merged };
    if ((await act({ action: "variables", variables: next }, `${saving} ${saving === 1 ? "variable" : "variables"} saved for ${scopeName}. They apply from the next deploy.`)).ok) onDone();
  };
  return (
    <form className="hosting-paste space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,auto)]">
        <label className="hosting-field">Paste your .env<textarea className="hosting-input hosting-mono hosting-paste-box" rows={6} spellCheck={false} autoFocus placeholder={"API_URL=https://api.example.com\nFEATURE_CHECKOUT_V2=on"} value={text} onChange={(e) => setText(e.target.value)} /></label>
        <div className="hosting-field">Applies to<ScopePicker scope={scope} environments={environments} onChange={setScope} className="hosting-input" /></div>
      </div>
      <p className="text-sm text-zinc-200" aria-live="polite">{plan.summary}</p>
      {(parsed.problems.length > 0 || parsed.duplicates.length > 0 || parsed.truncated) && (
        <ul className="space-y-1 text-sm text-zinc-400">
          {parsed.problems.map((p) => <li key={p.line}>{problemText(p)}</li>)}
          {parsed.duplicates.length > 0 && <li>{parsed.duplicates.join(", ")} appear{parsed.duplicates.length === 1 ? "s" : ""} more than once; the last line wins.</li>}
          {parsed.truncated && <li>Only the first 500 lines are read.</li>}
        </ul>
      )}
      {plan.rows.length > 0 && (
        <table className="hosting-table">
          <thead><tr><th scope="col">Name</th><th scope="col">Value</th><th scope="col">Saving</th></tr></thead>
          <tbody>{plan.rows.map((r) => (
            <tr key={r.key} className={r.keep ? undefined : "hosting-paste-held"}>
              <td className="hosting-mono">{r.key}</td>
              <td className="hosting-mono max-w-[22rem] truncate">{r.secret && !r.keep ? "Hidden" : r.value || <span className="text-zinc-500">(empty)</span>}{r.change === "changed" && r.keep && <div className="text-xs text-zinc-500">was {(variables[scope] ?? {})[r.key] || "(empty)"}</div>}</td>
              <td>{r.secret && !r.keep ? (
                <div className="text-sm"><p className="text-zinc-200">Held back: it looks like a credential.</p><p className="text-zinc-400">App variables are stored and shown as plain text. Add it as a secret under <a className="underline" href="/control/variables">Variables &amp; secrets</a>.</p>
                  <label className="mt-1 flex items-center gap-2 text-zinc-400"><input type="checkbox" checked={false} onChange={() => toggle(r.key)} /> Save as plain text anyway</label></div>
              ) : (
                <div className="text-sm"><span className="hosting-matrix-next">{CHANGE_LABEL[r.change]}</span>{r.secret && <label className="mt-1 flex items-center gap-2 text-zinc-400"><input type="checkbox" checked onChange={() => toggle(r.key)} /> Save as plain text anyway</label>}</div>
              )}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="hosting-btn hosting-btn-primary" disabled={busy || !plan.merged || saving === 0}>{busy ? "Saving…" : saving ? `Save ${saving} ${saving === 1 ? "variable" : "variables"}` : "Nothing to save"}</button>
        <button type="button" className="hosting-btn hosting-btn-quiet" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export { errorText };

// ---------- Alerts (Settings tab) ----------
export function AlertsPanel({ ops, act, busy }: { ops: Ops | null; act: OpsAction; busy: boolean }) {
  const saved = ops?.alerts?.settings;
  const [form, setForm] = useState<{ email: boolean; environments: AlertSettingsView["environments"]; down: boolean; crashes: boolean; deployFailed: boolean; newErrors: boolean; releaseWorse: boolean; deploySucceeded: boolean; jobFailed: boolean; jobMissed: boolean; diskLow: boolean; errorRatePct: string; p95Ms: string; monthlyRequests: string; monthlyGb: string; slackUrl: string; webhookUrl: string } | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [tested, setTested] = useState<string | null>(null);
  if (!ops || !saved) return null;
  const f = form ?? { email: saved.email, environments: saved.environments, down: saved.rules.down, crashes: saved.rules.crashes, deployFailed: saved.rules.deployFailed, newErrors: saved.rules.newErrors, releaseWorse: saved.rules.releaseWorse ?? true, deploySucceeded: saved.rules.deploySucceeded ?? false, jobFailed: saved.rules.jobFailed ?? true, jobMissed: saved.rules.jobMissed ?? true, diskLow: saved.rules.diskLow ?? true, errorRatePct: saved.rules.errorRatePct === null ? "" : String(saved.rules.errorRatePct), p95Ms: saved.rules.p95Ms === null ? "" : String(saved.rules.p95Ms), monthlyRequests: saved.rules.monthlyRequests == null ? "" : String(saved.rules.monthlyRequests), monthlyGb: saved.rules.monthlyGb == null ? "" : String(saved.rules.monthlyGb), slackUrl: "", webhookUrl: "" };
  const set = (patch: Partial<typeof f>) => setForm({ ...f, ...patch });
  const dis = busy || !ops.canEdit;
  const save = async () => {
    const payload: Record<string, unknown> = { action: "alerts", email: f.email, environments: f.environments, rules: { down: f.down, crashes: f.crashes, deployFailed: f.deployFailed, newErrors: f.newErrors, releaseWorse: f.releaseWorse, deploySucceeded: f.deploySucceeded, jobFailed: f.jobFailed, jobMissed: f.jobMissed, diskLow: f.diskLow, errorRatePct: f.errorRatePct.trim() ? Number(f.errorRatePct) : null, p95Ms: f.p95Ms.trim() ? Number(f.p95Ms) : null, monthlyRequests: f.monthlyRequests.trim() ? Number(f.monthlyRequests.replace(/[,_\s]/g, "")) : null, monthlyGb: f.monthlyGb.trim() ? Number(f.monthlyGb) : null } };
    if (f.slackUrl.trim()) payload.slackUrl = f.slackUrl.trim();
    if (f.webhookUrl.trim()) payload.webhookUrl = f.webhookUrl.trim();
    const r = await act(payload, "Alert settings saved.");
    if (r.ok) { setForm(null); if (typeof r.data?.webhookSecret === "string") setSecret(r.data.webhookSecret); }
  };
  const applyAgent = (v: SetupValues) => {
    const patch: Partial<typeof f> = {};
    for (const k of ["down", "crashes", "deployFailed", "newErrors", "releaseWorse", "deploySucceeded", "jobFailed", "jobMissed", "diskLow", "email"] as const) if (typeof v[k] === "boolean") patch[k] = v[k] as boolean;
    if (typeof v.errorRatePct === "number") patch.errorRatePct = String(v.errorRatePct);
    if (typeof v.p95Ms === "number") patch.p95Ms = String(v.p95Ms);
    if (typeof v.monthlyRequests === "number") patch.monthlyRequests = String(v.monthlyRequests);
    if (typeof v.monthlyGb === "number") patch.monthlyGb = String(v.monthlyGb);
    if (v.environments === "all" || v.environments === "not_dev" || v.environments === "production") patch.environments = v.environments;
    set(patch);
  };
  const check = (key: "down" | "crashes" | "deployFailed" | "newErrors" | "releaseWorse" | "deploySucceeded" | "jobFailed" | "jobMissed" | "diskLow", label: string, help: string) => (
    <label className="hosting-raised flex items-start gap-2 px-3 py-2 text-sm"><input type="checkbox" className="mt-0.5" disabled={dis} checked={f[key]} onChange={(e) => set({ [key]: e.target.checked })} /><span><span className="text-zinc-100">{label}</span><span className="block text-xs text-zinc-400">{help}</span></span></label>
  );
  return (
    <Panel title="Alerts" note="V19 watches every environment of this app and tells you when something is wrong, then again when it is fixed. Previews never alert."
      actions={ops.canEdit && <button type="button" className="hosting-btn" disabled={busy} onClick={async () => { const r = await act({ action: "alerts_test" }, "Test alert sent."); if (r.ok && Array.isArray(r.data?.delivered)) setTested((r.data.delivered as string[]).join(", ") || "nothing"); }}>Send test alert</button>}>
      {ops.canEdit && <SetupAssist task="hosting_alerts" className="mb-4" onApply={applyAgent} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <p className="hosting-eyebrow">When</p>
          {check("down", "An environment goes down", "Its health path fails two checks in a row (checked every minute).")}
          <div className="hosting-raised grid gap-3 px-3 py-2 text-sm sm:grid-cols-2">
            <label className="block"><span className="text-zinc-100">Server errors above (%)</span><span className="block text-xs text-zinc-400">Over 5 minutes, at least 50 requests. Empty turns it off.</span><input className="hosting-input" inputMode="decimal" disabled={dis} value={f.errorRatePct} placeholder="off" onChange={(e) => set({ errorRatePct: e.target.value })} /></label>
            <label className="block"><span className="text-zinc-100">p95 slower than (ms)</span><span className="block text-xs text-zinc-400">Over 5 minutes, at least 50 requests. Empty turns it off.</span><input className="hosting-input" inputMode="numeric" disabled={dis} value={f.p95Ms} placeholder="off" onChange={(e) => set({ p95Ms: e.target.value })} /></label>
          </div>
          {check("crashes", "A copy crashes or runs out of memory", "Docker restarts it; you hear about it at most once every 10 minutes.")}
          {check("deployFailed", "A deploy fails or is rolled back", "The previous version keeps serving; the message says why. Includes a gradual rollout V19 rolled back on its own.")}
          {check("newErrors", "A new kind of error appears", "The app prints an error it never printed before, or one you resolved comes back. At most once every 10 minutes per environment; see them all under Logs → Errors.")}
          {check("releaseWorse", "A release looks worse than the one before", "Half an hour after a release goes live, V19 compares its error lines and 5xx share with the release before it and tells you once if they are clearly up, so you can roll back from Deployments.")}
          {check("jobFailed", "A job fails", "A scheduled or manual run on the Jobs tab ends with an error. Told once, then again when every job's latest run succeeds.")}
          {check("jobMissed", "A job does not start", "A scheduled run has not started 10 minutes after its time, for example because the server is offline. Told once, then again when every job starts on time.")}
          {check("diskLow", "The server runs low on disk space", "The server running this app is 90% full or has under 2 GB free. Says what uses the space (images, build cache, databases, disks, backups); deletes nothing. Told once, then again when it is below 85%.")}
          {check("deploySucceeded", "A deploy goes live", "Off by default. Each release that starts serving all traffic, with its commit and branch; a gradual rollout once it is promoted. Useful for a team channel that lists every deploy.")}
          <div id="usage-limits" className="hosting-raised grid gap-3 px-3 py-2 text-sm sm:grid-cols-2">
            <p className="text-xs text-zinc-400 sm:col-span-2"><span className="text-zinc-100">Monthly limits.</span> The whole app, all environments and previews, per calendar month (UTC). You hear about it at 50%, 75% and 100%, once each. Nothing is ever stopped or slowed. Empty means no limit.</p>
            <label className="block"><span className="text-zinc-100">Requests a month</span><input className="hosting-input" inputMode="numeric" disabled={dis} value={f.monthlyRequests} placeholder="no limit" onChange={(e) => set({ monthlyRequests: e.target.value })} /></label>
            <label className="block"><span className="text-zinc-100">Data sent a month (GB)</span><input className="hosting-input" inputMode="decimal" disabled={dis} value={f.monthlyGb} placeholder="no limit" onChange={(e) => set({ monthlyGb: e.target.value })} /></label>
          </div>
          <label className="block text-sm"><span className="text-zinc-300">Environments</span>
            <select className="hosting-input" disabled={dis} value={f.environments} onChange={(e) => set({ environments: e.target.value as AlertSettingsView["environments"] })}>
              <option value="all">All environments</option><option value="not_dev">All except development</option><option value="production">Production only</option>
            </select>
          </label>
        </div>
        <div className="space-y-2">
          <p className="hosting-eyebrow">Send to</p>
          <label className="hosting-raised flex items-start gap-2 px-3 py-2 text-sm"><input type="checkbox" className="mt-0.5" disabled={dis} checked={f.email} onChange={(e) => set({ email: e.target.checked })} /><span><span className="text-zinc-100">Email owners and admins</span><span className="block text-xs text-zinc-400">Everyone with the owner or admin role and a verified email.</span></span></label>
          <div className="hosting-raised px-3 py-2 text-sm">
            <p className="text-zinc-100">Slack</p>
            <p className="text-xs text-zinc-400">{saved.slack ? <>Sending to <span className="hosting-mono">{saved.slack}</span>.</> : <>Paste an incoming webhook URL (Slack → Apps → Incoming Webhooks).</>}</p>
            <div className="mt-2 flex gap-2"><input className="hosting-input hosting-mono mt-0" disabled={dis} placeholder={saved.slack ? "Paste a new URL to replace it" : "https://hooks.slack.com/services/…"} value={f.slackUrl} onChange={(e) => set({ slackUrl: e.target.value })} aria-label="Slack incoming webhook URL" />
              {saved.slack && ops.canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => void act({ action: "alerts", slackUrl: null }, "Slack alerts removed.")}>Remove</button>}</div>
          </div>
          <div className="hosting-raised px-3 py-2 text-sm">
            <p className="text-zinc-100">Webhook</p>
            <p className="text-xs text-zinc-400">{saved.webhook ? <>Posting to <span className="hosting-mono">{saved.webhook}</span>, signed with <span className="hosting-mono">X-V19-Signature</span> (HMAC-SHA256 of <span className="hosting-mono">timestamp.body</span>).</> : <>V19 POSTs JSON to an HTTPS URL of yours, signed so you can check it came from V19.</>}</p>
            <div className="mt-2 flex gap-2"><input className="hosting-input hosting-mono mt-0" disabled={dis} placeholder={saved.webhook ? "Paste a new URL to replace it" : "https://example.com/hooks/v19"} value={f.webhookUrl} onChange={(e) => set({ webhookUrl: e.target.value })} aria-label="Webhook URL" />
              {saved.webhook && ops.canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={async () => { const r = await act({ action: "alerts", rotateWebhookSecret: true }, "New signing secret created; the old one stopped working."); if (r.ok && typeof r.data?.webhookSecret === "string") setSecret(r.data.webhookSecret); }}>New secret</button>}
              {saved.webhook && ops.canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => void act({ action: "alerts", webhookUrl: null }, "Webhook alerts removed.")}>Remove</button>}</div>
          </div>
          {secret && (
            <div className="rounded-lg border border-white/10 bg-white/4 p-3 text-xs text-amber-100">
              <p>Signing secret. Copy it now; V19 can&apos;t show it again.</p>
              <div className="mt-2 flex gap-2"><input readOnly className="hosting-input hosting-mono mt-0" value={secret} aria-label="Webhook signing secret" onFocus={(e) => e.currentTarget.select()} /><button type="button" className="hosting-btn" onClick={() => void navigator.clipboard?.writeText(secret)}>Copy</button></div>
            </div>
          )}
          {tested && <p className="text-xs text-zinc-400" role="status">Test sent to: {tested}.</p>}
        </div>
      </div>
      {ops.canEdit && <div className="mt-4 flex gap-2"><button type="button" className="hosting-btn hosting-btn-primary" disabled={busy || !form} onClick={() => void save()}>Save alerts</button>{form && <button type="button" className="hosting-btn hosting-btn-quiet" onClick={() => setForm(null)}>Cancel</button>}</div>}
    </Panel>
  );
}

type RedirectRow = { from: string; to: string; status: string };
type HeaderRow = { path: string; name: string; value: string };
type FirewallRow = { id: string; name: string; action: FirewallAction; path: string; methods: string[]; userAgent: string; headerName: string; headerContains: string };
type LimitRow = { id: string; name: string; action: RateLimitAction; path: string; methods: string[]; limit: string; windowSeconds: RateLimitWindow };
const limitRowOf = (l: RateLimitRule): LimitRow => ({ id: l.id, name: l.name, action: l.action, path: l.path, methods: [...l.methods], limit: String(l.limit), windowSeconds: l.windowSeconds });
const firewallRowOf = (r: FirewallRule): FirewallRow => ({ id: r.id, name: r.name, action: r.action, path: r.path ?? "", methods: [...r.methods], userAgent: r.userAgent ?? "", headerName: r.header?.name ?? "", headerContains: r.header?.contains ?? "" });
type RewriteRow = { from: string; to: string };
type DomainRedirectRow = { from: string; to: string; status: string };

/** Redirects, response headers and password protection. Servers apply them within a minute, without a redeploy. */
const ipList = (text: string) => text.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

export function RoutingPanel({ ops, act, busy }: { ops: Ops | null; act: OpsAction; busy: boolean }) {
  const saved = ops?.routing;
  const [form, setForm] = useState<{ redirects: RedirectRow[]; domainRedirects: DomainRedirectRow[]; rewrites: RewriteRow[]; headers: HeaderRow[]; protect: RoutingView["protect"]; password: string; blockIps: string; allowIps: string; fwRules: FirewallRow[]; limits: LimitRow[]; managed: ManagedRuleSets; maintenanceIds: string[]; maintenanceMessage: string; maintenanceIps: string; trailingSlash: TrailingSlash; cleanUrls: boolean } | null>(null);
  const [token, setToken] = useState<string | null>(null);
  if (!ops || !saved) return null;
  const f = form ?? { redirects: saved.redirects.map((r) => ({ ...r, status: String(r.status) })), domainRedirects: (saved.domainRedirects ?? []).map((r) => ({ ...r, status: String(r.status) })), rewrites: (saved.rewrites ?? []).map((r) => ({ ...r })), headers: saved.headers.map((h) => ({ ...h })), protect: saved.protect, password: "", blockIps: saved.firewall.blockIps.join("\n"), allowIps: saved.firewall.allowIps.join("\n"), fwRules: (saved.firewall.rules ?? []).map(firewallRowOf), limits: (saved.firewall.rateLimits ?? []).map(limitRowOf), managed: { ...(saved.firewall.managed ?? EMPTY_MANAGED_SETS) }, maintenanceIds: saved.maintenance?.environmentIds ?? [], maintenanceMessage: saved.maintenance?.message ?? "", maintenanceIps: (saved.maintenance?.allowIps ?? []).join("\n"), trailingSlash: (saved.urls ?? DEFAULT_URL_STYLE).trailingSlash, cleanUrls: (saved.urls ?? DEFAULT_URL_STYLE).cleanUrls };
  const set = (patch: Partial<typeof f>) => setForm({ ...f, ...patch });
  const dis = busy || !ops.canEdit;
  const payload = (extra: Record<string, unknown> = {}) => ({
    action: "routing", protect: f.protect,
    redirects: f.redirects.filter((r) => r.from.trim() || r.to.trim()).map((r) => ({ from: r.from.trim(), to: r.to.trim(), status: Number(r.status) })),
    rewrites: f.rewrites.filter((r) => r.from.trim() || r.to.trim()).map((r) => ({ from: r.from.trim(), to: r.to.trim() })),
    domainRedirects: f.domainRedirects.filter((r) => r.from || r.to).map((r) => ({ from: r.from, to: r.to, status: Number(r.status) })),
    headers: f.headers.filter((h) => h.name.trim() || h.value.trim()).map((h) => ({ path: h.path.trim() || "/*", name: h.name.trim(), value: h.value.trim() })),
    firewall: {
      blockIps: ipList(f.blockIps), allowIps: ipList(f.allowIps),
      rules: f.fwRules.map((r) => ({ id: r.id, name: r.name.trim(), action: r.action, path: r.path.trim() || null, methods: r.methods, userAgent: r.userAgent.trim() || null, header: r.headerName.trim() || r.headerContains.trim() ? { name: r.headerName.trim(), contains: r.headerContains.trim() } : null })),
      managed: f.managed,
      rateLimits: f.limits.map((l) => ({ id: l.id, name: l.name.trim(), action: l.action, path: l.path.trim(), methods: l.methods, limit: Number(l.limit.replace(/[,_\s]/g, "")), windowSeconds: l.windowSeconds })),
    },
    maintenance: { environmentIds: f.maintenanceIds.filter((id) => ops.environments.some((e) => e.environmentId === id)), message: f.maintenanceMessage.trim(), allowIps: ipList(f.maintenanceIps) },
    urls: { trailingSlash: f.trailingSlash, cleanUrls: f.cleanUrls },
    ...(f.password ? { password: f.password } : {}), ...extra,
  });
  const save = async () => { const r = await act(payload(), "Routing saved. Servers apply it within a minute."); if (r.ok) setForm(null); };
  const editRedirect = (i: number, patch: Partial<RedirectRow>) => set({ redirects: f.redirects.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const editDomainRedirect = (i: number, patch: Partial<DomainRedirectRow>) => set({ domainRedirects: f.domainRedirects.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const domains = saved.domains ?? [];
  // The usual one: www.example.com → example.com, offered in one press when both are the app's domains.
  const wwwPair = domains.map((d) => (d.startsWith("www.") && domains.includes(d.slice(4)) ? { from: d, to: d.slice(4) } : null)).find((p) => p && !f.domainRedirects.some((r) => r.from === p.from)) ?? null;
  const editRewrite = (i: number, patch: Partial<RewriteRow>) => set({ rewrites: f.rewrites.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const editFw = (i: number, patch: Partial<FirewallRow>) => set({ fwRules: f.fwRules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const editLimit = (i: number, patch: Partial<LimitRow>) => set({ limits: f.limits.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const hitsOf = (id: string) => saved.firewallHits?.find((h) => h.ruleId === id);
  const editHeader = (i: number, patch: Partial<HeaderRow>) => set({ headers: f.headers.map((h, j) => (j === i ? { ...h, ...patch } : h)) });
  const applyAgent = (v: SetupValues) => {
    const lines = (text: string, add: unknown) => [...new Set([...text.split("\n").map((x) => x.trim()).filter(Boolean), ...(Array.isArray(add) ? add.filter((x): x is string => typeof x === "string") : [])])].join("\n");
    set({
      redirects: [...f.redirects, ...rowsOf(v.redirects).map((r) => ({ from: str(r.from), to: str(r.to), status: str(r.status, "308") }))].slice(0, 50),
      rewrites: [...f.rewrites, ...rowsOf(v.rewrites).map((r) => ({ from: str(r.from), to: str(r.to) }))].slice(0, 20),
      headers: [...f.headers, ...rowsOf(v.headers).map((h) => ({ path: str(h.path, "/*"), name: str(h.name), value: str(h.value) }))].slice(0, 20),
      blockIps: lines(f.blockIps, v.blockIps), allowIps: lines(f.allowIps, v.allowIps),
      ...(v.protect === "previews" || v.protect === "non_production" ? { protect: v.protect } : {}),
    });
  };
  return (
    <Panel title="Routing and protection" note="Applied by the server in front of the app, in every environment, within a minute of saving. No redeploy needed.">
      {ops.canEdit && <SetupAssist task="hosting_routing" className="mb-4" onApply={applyAgent} />}
      <div className="space-y-4">
        <div>
          <p className="hosting-eyebrow">Password protection</p>
          <p className="mt-1 text-xs text-zinc-400">{saved.passwordSet ? <>On for {saved.protect === "previews" ? "pull-request previews" : "previews and every environment except production"}. Visitors sign in with user <span className="hosting-mono">v19</span> and the password. V19 stores only a hash.</> : "Off. Set a password to keep previews (and optionally non-production environments) private. Health checks and V19's own probes are not affected."}</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <input type="password" autoComplete="new-password" className="hosting-input mt-0" disabled={dis} placeholder={saved.passwordSet ? "New password (leave empty to keep)" : "Password (8 characters or more)"} value={f.password} onChange={(e) => set({ password: e.target.value })} aria-label="Protection password" />
            <select className="hosting-input mt-0" disabled={dis} value={f.protect} onChange={(e) => set({ protect: e.target.value as RoutingView["protect"] })} aria-label="What is protected">
              <option value="previews">Pull-request previews</option><option value="non_production">Previews and non-production environments</option>
            </select>
            {saved.passwordSet && ops.canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => void act(payload({ password: null }), "Password protection removed.").then((r) => { if (r.ok) setForm(null); })}>Remove password</button>}
          </div>
        </div>
        <div>
          <p className="hosting-eyebrow">Sign in with V19</p>
          <p className="mt-1 text-xs text-zinc-400">Instead of sharing a password, visitors of the same protected addresses sign in with their own V19 account, and only people in this workspace get in. Every workspace rule still applies (session length, sign-outs, company sign-in, IP allow list), and each visit is in Activity. The password and the automation token keep working beside it. A sign-in lasts 12 hours on that address; signing everyone out ends them all within a minute. Needs agent 0.15.0 or later on the server.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            {saved.memberSignIn ? <><StatusPill label="On" tone="ok" /><span className="text-xs text-zinc-400">since {new Date(saved.memberSignIn.changedAt).toLocaleDateString()}, for {f.protect === "previews" ? "pull-request previews" : "previews and every environment except production"}</span></> : <span className="text-xs text-zinc-500">Off.</span>}
            {saved.memberSignIn && !saved.memberSignIn.available && <StatusPill label="Not available right now: nobody gets in" tone="bad" />}
            {ops.canEdit && !saved.memberSignIn && <button type="button" className="hosting-btn text-xs" disabled={busy} onClick={() => void act({ action: "member_sign_in", mode: "on" }, "Sign in with V19 is on. Servers apply it within a minute.")}>Turn on</button>}
            {ops.canEdit && saved.memberSignIn && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => void act({ action: "member_sign_in", mode: "sign_out_everyone" }, "Everyone is signed out within a minute.")}>Sign everyone out</button>}
            {ops.canEdit && saved.memberSignIn && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => void act({ action: "member_sign_in", mode: "off" }, saved.passwordSet ? "Sign in with V19 is off; the password still protects these addresses." : "Sign in with V19 is off; these addresses are open again within a minute.")}>Turn off</button>}
          </div>
        </div>
        <div>
          <p className="hosting-eyebrow">Automation access</p>
          <p className="mt-1 text-xs text-zinc-400">A token for end-to-end tests, uptime monitors and link checkers, so they get past the password or sign in with V19 without anyone sharing a password. They sign in with user <span className="hosting-mono">automation</span> and the token wherever protection applies, like <span className="hosting-mono">curl -u automation:$TOKEN</span> or Playwright&apos;s <span className="hosting-mono">httpCredentials</span>. V19 stores only a hash; replacing or removing it stops the old token within a minute. Needs agent 0.14.0 or later on the server.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            {saved.automation ? <><StatusPill label="Token active" tone="ok" /><span className="text-xs text-zinc-400">made {new Date(saved.automation.createdAt).toLocaleDateString()}</span></> : <span className="text-xs text-zinc-500">No token.</span>}
            {saved.automation && !saved.passwordSet && !saved.memberSignIn && <span className="text-xs text-zinc-500">Nothing is protected right now, so it isn&apos;t needed yet.</span>}
            {ops.canEdit && <button type="button" className="hosting-btn text-xs" disabled={busy} onClick={async () => { const r = await act({ action: "automation_token_create" }, saved.automation ? "New automation token made; the old one stops working within a minute." : "Automation token made."); if (r.ok && typeof r.data?.secret === "string") setToken(r.data.secret); }}>{saved.automation ? "Replace token" : "Make a token"}</button>}
            {saved.automation && ops.canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={async () => { const r = await act({ action: "automation_token_remove" }, "Automation token removed."); if (r.ok) setToken(null); }}>Remove token</button>}
          </div>
          {token && (
            <div className="mt-2 rounded-lg border border-white/10 bg-white/4 p-3 text-xs text-zinc-200">
              <p>Automation token. Copy it now into your test or monitor settings; V19 can&apos;t show it again.</p>
              <div className="mt-2 flex gap-2"><input readOnly className="hosting-input hosting-mono mt-0" value={token} aria-label="Automation token" onFocus={(e) => e.currentTarget.select()} /><button type="button" className="hosting-btn" onClick={() => void navigator.clipboard?.writeText(token)}>Copy</button></div>
            </div>
          )}
        </div>
        <div>
          <p className="hosting-eyebrow">Firewall</p>
          <p className="mt-1 text-xs text-zinc-400">One address or range per line, like <span className="hosting-mono">203.0.113.7</span>, <span className="hosting-mono">10.0.0.0/8</span> or <span className="hosting-mono">2001:db8::/32</span>. Refused visitors get 403 before anything else runs. Leave “Only allow” empty to let everyone else in.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-zinc-400">Block<textarea className="hosting-input hosting-mono h-20" disabled={dis} value={f.blockIps} placeholder="203.0.113.7" onChange={(e) => set({ blockIps: e.target.value })} /></label>
            <label className="text-xs text-zinc-400">Only allow<textarea className="hosting-input hosting-mono h-20" disabled={dis} value={f.allowIps} placeholder="Everyone (empty)" onChange={(e) => set({ allowIps: e.target.value })} /></label>
          </div>
          <p className="mt-3 text-xs font-medium text-zinc-300">Protection sets</p>
          <p className="mt-1 text-xs text-zinc-400">Ready-made lists V19 keeps for you, checked before your own rules. Start on <strong className="font-medium text-zinc-300">Count only</strong> to see what a set would catch, then switch it to <strong className="font-medium text-zinc-300">Refuse</strong>. Needs agent 0.17.0 or later on the server.</p>
          {saved.firewallHits === null && Object.values(saved.firewall.managed ?? EMPTY_MANAGED_SETS).some((m) => m !== "off") && <p className="mt-1 text-xs text-zinc-500">Counts can&apos;t be read right now.</p>}
          <div className="mt-2 space-y-2">
            {MANAGED_SETS.map((m) => {
              const savedMode = (saved.firewall.managed ?? EMPTY_MANAGED_SETS)[m.key];
              return (
                <div key={m.key} className="rounded-lg border border-white/10 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-zinc-200">{m.name}</p>
                    <select className="hosting-input mt-0 w-auto" disabled={dis} value={f.managed[m.key]} aria-label={`${m.name} mode`} onChange={(e) => set({ managed: { ...f.managed, [m.key]: e.target.value as ManagedSetMode } })}>
                      <option value="off">Off</option><option value="log">Count only</option><option value="deny">Refuse</option>
                    </select>
                  </div>
                  <p className="mt-1 text-xs text-zinc-400">{m.explain} {m.caution}</p>
                  {savedMode !== "off" && saved.firewallHits && <p className="mt-1 text-xs text-zinc-500">{firewallHitsLine(savedMode, hitsOf(MANAGED_SET_IDS[m.key]), new Date())}</p>}
                  <details className="mt-1 text-xs text-zinc-500"><summary className="cursor-pointer">What it matches ({m.entries.length})</summary><p className="hosting-mono mt-1 break-words">{m.entries.join("  ")}</p></details>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-xs font-medium text-zinc-300">Rules</p>
          <p className="mt-1 text-xs text-zinc-400">Match requests by path, method, User-Agent or another header; every condition you fill in must hold. <strong className="font-medium text-zinc-300">Refuse</strong> answers 403 before the password and the app. <strong className="font-medium text-zinc-300">Count only</strong> lets requests through and counts them, so you can see what a rule would catch before it blocks anyone. Paths ignore case; User-Agent and header text is case-sensitive. Up to 20 rules. Needs agent 0.16.0 or later on the server.</p>
          {saved.firewallHits === null && (saved.firewall.rules ?? []).length > 0 && <p className="mt-1 text-xs text-zinc-500">Counts can&apos;t be read right now.</p>}
          <div className="mt-2 space-y-2">
            {f.fwRules.map((r, i) => {
              const savedRule = (saved.firewall.rules ?? []).find((x) => x.id === r.id);
              return (
                <div key={r.id} className="rounded-lg border border-white/10 p-3">
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                    <input className="hosting-input mt-0" disabled={dis} maxLength={60} value={r.name} placeholder="Name, like Block scanners" aria-label={`Rule ${i + 1} name`} onChange={(e) => editFw(i, { name: e.target.value })} />
                    <select className="hosting-input mt-0" disabled={dis} value={r.action} aria-label={`Rule ${i + 1} action`} onChange={(e) => editFw(i, { action: e.target.value as FirewallAction })}>
                      <option value="deny">Refuse</option><option value="log">Count only</option>
                    </select>
                    {ops.canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => set({ fwRules: f.fwRules.filter((_, j) => j !== i) })}>Remove</button>}
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <label className="text-xs text-zinc-400">Path (ends in * for everything under it)<input className="hosting-input hosting-mono" disabled={dis} value={r.path} placeholder="/wp-admin*" onChange={(e) => editFw(i, { path: e.target.value })} /></label>
                    <label className="text-xs text-zinc-400">User-Agent contains<input className="hosting-input hosting-mono" disabled={dis} maxLength={80} value={r.userAgent} placeholder="sqlmap" onChange={(e) => editFw(i, { userAgent: e.target.value })} /></label>
                    <label className="text-xs text-zinc-400">Header<input className="hosting-input hosting-mono" disabled={dis} maxLength={64} value={r.headerName} placeholder="X-Forwarded-Proto" onChange={(e) => editFw(i, { headerName: e.target.value })} /></label>
                    <label className="text-xs text-zinc-400">contains<input className="hosting-input hosting-mono" disabled={dis} maxLength={80} value={r.headerContains} placeholder="http" onChange={(e) => editFw(i, { headerContains: e.target.value })} /></label>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-3" role="group" aria-label={`Rule ${i + 1} methods`}>
                    <span className="text-xs text-zinc-400">Methods (none ticked = any)</span>
                    {FIREWALL_METHODS.map((m) => (
                      <label key={m} className="flex items-center gap-1 text-xs text-zinc-300 hosting-mono">
                        <input type="checkbox" disabled={dis} checked={r.methods.includes(m)} onChange={(e) => editFw(i, { methods: e.target.checked ? [...r.methods, m] : r.methods.filter((x) => x !== m) })} />{m}
                      </label>
                    ))}
                  </div>
                  {savedRule && <p className="mt-2 text-xs text-zinc-500">{describeFirewallRule(savedRule)}. {saved.firewallHits ? firewallHitsLine(savedRule.action, hitsOf(r.id), new Date()) : null}</p>}
                </div>
              );
            })}
          </div>
          {ops.canEdit && f.fwRules.length < 20 && <button type="button" className="hosting-btn hosting-btn-quiet mt-2 text-xs" disabled={busy} onClick={() => set({ fwRules: [...f.fwRules, { id: newFirewallRuleId([...f.fwRules, ...f.limits].map((r) => r.id)), name: "", action: "log", path: "", methods: [], userAgent: "", headerName: "", headerContains: "" }] })}>Add a rule</button>}
          <p className="mt-3 text-xs font-medium text-zinc-300">Rate limits</p>
          <p className="mt-1 text-xs text-zinc-400">Cap how many requests one visitor address may send to a path in a window, like 10 sign-in attempts a minute. <strong className="font-medium text-zinc-300">Refuse</strong> answers the rest with 429 and Retry-After. <strong className="font-medium text-zinc-300">Count only</strong> lets them through and counts them, so you can pick a limit before it refuses anyone. The server counts each environment separately and starts again after a restart. While its agent restarts (a few seconds), these paths answer 502. Up to {MAX_RATE_LIMITS} limits. Needs agent 0.18.0 or later on the server.</p>
          {saved.firewallHits === null && (saved.firewall.rateLimits ?? []).length > 0 && <p className="mt-1 text-xs text-zinc-500">Counts can&apos;t be read right now.</p>}
          <div className="mt-2 space-y-2">
            {f.limits.map((l, i) => {
              const savedLimit = (saved.firewall.rateLimits ?? []).find((x) => x.id === l.id);
              return (
                <div key={l.id} className="rounded-lg border border-white/10 p-3">
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                    <input className="hosting-input mt-0" disabled={dis} maxLength={60} value={l.name} placeholder="Name, like Sign-in attempts" aria-label={`Rate limit ${i + 1} name`} onChange={(e) => editLimit(i, { name: e.target.value })} />
                    <select className="hosting-input mt-0" disabled={dis} value={l.action} aria-label={`Rate limit ${i + 1} action`} onChange={(e) => editLimit(i, { action: e.target.value as RateLimitAction })}>
                      <option value="deny">Refuse</option><option value="log">Count only</option>
                    </select>
                    {ops.canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => set({ limits: f.limits.filter((_, j) => j !== i) })}>Remove</button>}
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                    <label className="text-xs text-zinc-400">Path (ends in * for everything under it)<input className="hosting-input hosting-mono" disabled={dis} value={l.path} placeholder="/api/login" onChange={(e) => editLimit(i, { path: e.target.value })} /></label>
                    <label className="text-xs text-zinc-400">Requests<input className="hosting-input hosting-mono" disabled={dis} inputMode="numeric" value={l.limit} placeholder="10" onChange={(e) => editLimit(i, { limit: e.target.value })} /></label>
                    <label className="text-xs text-zinc-400">per<select className="hosting-input" disabled={dis} value={l.windowSeconds} onChange={(e) => editLimit(i, { windowSeconds: Number(e.target.value) as RateLimitWindow })}>
                      {RATE_LIMIT_WINDOWS.map((w) => <option key={w} value={w}>{WINDOW_LABEL[w]}</option>)}
                    </select></label>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-3" role="group" aria-label={`Rate limit ${i + 1} methods`}>
                    <span className="text-xs text-zinc-400">Methods (none ticked = any)</span>
                    {FIREWALL_METHODS.map((m) => (
                      <label key={m} className="flex items-center gap-1 text-xs text-zinc-300 hosting-mono">
                        <input type="checkbox" disabled={dis} checked={l.methods.includes(m)} onChange={(e) => editLimit(i, { methods: e.target.checked ? [...l.methods, m] : l.methods.filter((x) => x !== m) })} />{m}
                      </label>
                    ))}
                  </div>
                  {savedLimit && <p className="mt-2 text-xs text-zinc-500">{describeRateLimit(savedLimit)}. {saved.firewallHits ? rateLimitHitsLine(savedLimit.action, hitsOf(l.id), new Date()) : null}</p>}
                </div>
              );
            })}
          </div>
          {ops.canEdit && f.limits.length < MAX_RATE_LIMITS && <button type="button" className="hosting-btn hosting-btn-quiet mt-2 text-xs" disabled={busy} onClick={() => set({ limits: [...f.limits, { id: newFirewallRuleId([...f.fwRules, ...f.limits].map((r) => r.id)), name: "", action: "log", path: "", methods: [], limit: "60", windowSeconds: 60 }] })}>Add a rate limit</button>}
        </div>
        <div>
          <p className="hosting-eyebrow">Maintenance mode</p>
          <p className="mt-1 text-xs text-zinc-400">While it is on, visitors to the ticked environments get a plain maintenance page (status 503 with Retry-After, never cached) instead of the app. The app keeps running, V19&apos;s health checks still reach it, and the maintenance page is not counted as errors or traffic. Addresses under “Still let in” see the app as usual, so you can check your work. Previews are never affected. Needs agent 0.13.0 or later on the server.</p>
          {!ops.environments.length ? <p className="mt-2 text-xs text-zinc-500">This app doesn&apos;t run in any environment yet.</p> : (
            <>
              <div className="mt-2 flex flex-wrap gap-3">
                {ops.environments.map((e) => (
                  <label key={e.environmentId} className="flex items-center gap-2 text-xs text-zinc-300">
                    <input type="checkbox" disabled={dis} checked={f.maintenanceIds.includes(e.environmentId)} onChange={(ev) => set({ maintenanceIds: ev.target.checked ? [...f.maintenanceIds, e.environmentId] : f.maintenanceIds.filter((id) => id !== e.environmentId) })} />
                    {e.environmentName}{e.tier === "prod" && <span className="text-zinc-500">(production)</span>}
                  </label>
                ))}
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-zinc-400">Message on the page<input className="hosting-input" disabled={dis} maxLength={200} value={f.maintenanceMessage} placeholder="We're making some improvements. Please check back in a few minutes." onChange={(e) => set({ maintenanceMessage: e.target.value })} /></label>
                <label className="text-xs text-zinc-400">Still let in (one address or range per line)<textarea className="hosting-input hosting-mono h-16" disabled={dis} value={f.maintenanceIps} placeholder="203.0.113.7" onChange={(e) => set({ maintenanceIps: e.target.value })} /></label>
              </div>
              <p className="mt-1 text-xs text-zinc-500">One sentence, up to 200 characters, without quotes, braces, backslashes or &lt; &gt; &amp;.</p>
            </>
          )}
        </div>
        <div>
          <p className="hosting-eyebrow">Domain redirects</p>
          <p className="mt-1 text-xs text-zinc-400">Send every visit to one of this app&apos;s domains to the same page on another of its domains, like <span className="hosting-mono">www.example.com</span> → <span className="hosting-mono">example.com</span>. Keep both domains on the app so each keeps its certificate. Runs before the password and every other rule. Needs agent 0.12.0 or later on the server.</p>
          {domains.length < 2 ? <p className="mt-2 text-xs text-zinc-500">Add at least two custom domains to this app (Domains tab) to redirect one to the other.</p> : (
            <>
              <ul className="mt-2 space-y-2">
                {f.domainRedirects.map((r, i) => (
                  <li key={i} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem_auto]">
                    <select className="hosting-input hosting-mono mt-0" disabled={dis} value={r.from} onChange={(e) => editDomainRedirect(i, { from: e.target.value })} aria-label={`Domain redirect ${i + 1} from`}>
                      <option value="">Choose a domain</option>{domains.map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                    <select className="hosting-input hosting-mono mt-0" disabled={dis} value={r.to} onChange={(e) => editDomainRedirect(i, { to: e.target.value })} aria-label={`Domain redirect ${i + 1} to`}>
                      <option value="">Send visitors to</option>{domains.filter((d) => d !== r.from).map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                    <select className="hosting-input mt-0" disabled={dis} value={r.status} onChange={(e) => editDomainRedirect(i, { status: e.target.value })} aria-label={`Domain redirect ${i + 1} status`}>
                      <option value="308">308 permanent</option><option value="301">301 permanent</option><option value="307">307 temporary</option><option value="302">302 temporary</option>
                    </select>
                    <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={dis} onClick={() => set({ domainRedirects: f.domainRedirects.filter((_, j) => j !== i) })}>Remove</button>
                  </li>
                ))}
              </ul>
              {ops.canEdit && f.domainRedirects.length < 10 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {wwwPair && <button type="button" className="hosting-btn text-xs" disabled={dis} onClick={() => set({ domainRedirects: [...f.domainRedirects, { ...wwwPair, status: "308" }] })}>Redirect {wwwPair.from} to {wwwPair.to}</button>}
                  <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={dis} onClick={() => set({ domainRedirects: [...f.domainRedirects, { from: "", to: "", status: "308" }] })}>Add domain redirect</button>
                </div>
              )}
            </>
          )}
        </div>
        <div>
          <p className="hosting-eyebrow">URL style</p>
          <p className="mt-1 text-xs text-zinc-400">Give every page one address, so search engines and caches see one page instead of two. V19 sends a permanent redirect (308) and keeps the query. Your own redirects below go first; write their sources in the style you choose here. Needs agent 0.19.0.</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <select className="hosting-input mt-0 w-auto" disabled={dis} value={f.trailingSlash} onChange={(e) => set({ trailingSlash: e.target.value as TrailingSlash })} aria-label="Trailing slash">
              <option value="keep">Trailing slash: leave as typed</option>
              <option value="remove">Remove trailing slash (/about/ → /about)</option>
              <option value="add">Add trailing slash (/about → /about/)</option>
            </select>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={dis} checked={f.cleanUrls} onChange={(e) => set({ cleanUrls: e.target.checked })} /> Clean URLs (drop .html)</label>
          </div>
          <p className="mt-1 text-xs text-zinc-500">{describeUrlStyle({ trailingSlash: f.trailingSlash, cleanUrls: f.cleanUrls })}.</p>
        </div>
        <div>
          <p className="hosting-eyebrow">Redirects</p>
          <p className="mt-1 text-xs text-zinc-400">Exact paths, or a path ending in <span className="hosting-mono">*</span> to match everything under it; a <span className="hosting-mono">*</span> at the end of the destination keeps the rest of the path. Destinations can be paths or https:// addresses.</p>
          <ul className="mt-2 space-y-2">
            {f.redirects.map((r, i) => (
              <li key={i} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem_auto]">
                <input className="hosting-input hosting-mono mt-0" disabled={dis} value={r.from} placeholder="/blog/*" onChange={(e) => editRedirect(i, { from: e.target.value })} aria-label={`Redirect ${i + 1} from`} />
                <input className="hosting-input hosting-mono mt-0" disabled={dis} value={r.to} placeholder="/news/*" onChange={(e) => editRedirect(i, { to: e.target.value })} aria-label={`Redirect ${i + 1} to`} />
                <select className="hosting-input mt-0" disabled={dis} value={r.status} onChange={(e) => editRedirect(i, { status: e.target.value })} aria-label={`Redirect ${i + 1} status`}>
                  <option value="308">308 permanent</option><option value="301">301 permanent</option><option value="307">307 temporary</option><option value="302">302 temporary</option>
                </select>
                <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={dis} onClick={() => set({ redirects: f.redirects.filter((_, j) => j !== i) })}>Remove</button>
              </li>
            ))}
          </ul>
          {ops.canEdit && f.redirects.length < 50 && <button type="button" className="hosting-btn mt-2 text-xs" disabled={dis} onClick={() => set({ redirects: [...f.redirects, { from: "", to: "", status: "308" }] })}>Add redirect</button>}
        </div>
        <div>
          <p className="hosting-eyebrow">Rewrites</p>
          <p className="mt-1 text-xs text-zinc-400">Serve another path of this app, or a page of another public site, while the address bar keeps showing yours, like <span className="hosting-mono">/docs/*</span> → <span className="hosting-mono">https://docs.example.com/*</span>. Outside sites must be https and named (no IP address, port or local name). Redirects run first. Needs agent 0.11.0 or later on the server.</p>
          <ul className="mt-2 space-y-2">
            {f.rewrites.map((r, i) => (
              <li key={i} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                <input className="hosting-input hosting-mono mt-0" disabled={dis} value={r.from} placeholder="/docs/*" onChange={(e) => editRewrite(i, { from: e.target.value })} aria-label={`Rewrite ${i + 1} from`} />
                <input className="hosting-input hosting-mono mt-0" disabled={dis} value={r.to} placeholder="https://docs.example.com/*" onChange={(e) => editRewrite(i, { to: e.target.value })} aria-label={`Rewrite ${i + 1} serves`} />
                <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={dis} onClick={() => set({ rewrites: f.rewrites.filter((_, j) => j !== i) })}>Remove</button>
              </li>
            ))}
          </ul>
          {ops.canEdit && f.rewrites.length < 20 && <button type="button" className="hosting-btn mt-2 text-xs" disabled={dis} onClick={() => set({ rewrites: [...f.rewrites, { from: "", to: "" }] })}>Add rewrite</button>}
        </div>
        <div>
          <p className="hosting-eyebrow">Response headers</p>
          <p className="mt-1 text-xs text-zinc-400">Set on every response for matching paths (<span className="hosting-mono">/*</span> is everything), replacing what the app sends. Useful for security headers like Strict-Transport-Security or Content-Security-Policy.</p>
          <ul className="mt-2 space-y-2">
            {f.headers.map((h, i) => (
              <li key={i} className="grid gap-2 sm:grid-cols-[8rem_minmax(0,12rem)_minmax(0,1fr)_auto]">
                <input className="hosting-input hosting-mono mt-0" disabled={dis} value={h.path} placeholder="/*" onChange={(e) => editHeader(i, { path: e.target.value })} aria-label={`Header ${i + 1} path`} />
                <input className="hosting-input hosting-mono mt-0" disabled={dis} value={h.name} placeholder="X-Frame-Options" onChange={(e) => editHeader(i, { name: e.target.value })} aria-label={`Header ${i + 1} name`} />
                <input className="hosting-input hosting-mono mt-0" disabled={dis} value={h.value} placeholder="DENY" onChange={(e) => editHeader(i, { value: e.target.value })} aria-label={`Header ${i + 1} value`} />
                <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={dis} onClick={() => set({ headers: f.headers.filter((_, j) => j !== i) })}>Remove</button>
              </li>
            ))}
          </ul>
          {ops.canEdit && f.headers.length < 20 && <button type="button" className="hosting-btn mt-2 text-xs" disabled={dis} onClick={() => set({ headers: [...f.headers, { path: "/*", name: "", value: "" }] })}>Add header</button>}
        </div>
      </div>
      {ops.canEdit && <div className="mt-4 flex gap-2"><button type="button" className="hosting-btn hosting-btn-primary" disabled={busy || !form} onClick={() => void save()}>Save routing</button>{form && <button type="button" className="hosting-btn hosting-btn-quiet" onClick={() => setForm(null)}>Cancel</button>}</div>}
    </Panel>
  );
}

const DRAIN_STREAMS: Array<{ id: "build" | "deploy" | "app"; label: string }> = [{ id: "build", label: "Build" }, { id: "deploy", label: "Deploy" }, { id: "app", label: "App output" }];

export function LogDrainPanel({ ops, act, busy }: { ops: Ops | null; act: OpsAction; busy: boolean }) {
  const saved = ops?.logDrain;
  const [form, setForm] = useState<{ url: string; streams: LogDrainView["streams"] } | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [tested, setTested] = useState<string | null>(null);
  if (!ops || !saved) return null;
  const f = form ?? { url: "", streams: saved.streams };
  const dis = busy || !ops.canEdit;
  const keep = (r: { ok: boolean; data?: Record<string, unknown> }) => { if (r.ok) { setForm(null); setTested(null); if (typeof r.data?.secret === "string") setSecret(r.data.secret); } };
  const save = async () => keep(await act({ action: "log_drain", streams: f.streams, ...(f.url.trim() ? { url: f.url.trim() } : {}) }, "Log drain saved. New lines are forwarded as servers send them."));
  const applyAgent = (v: SetupValues) => setForm({ url: typeof v.url === "string" ? v.url : f.url, streams: Array.isArray(v.streams) ? DRAIN_STREAMS.map((x) => x.id).filter((id) => (v.streams as unknown[]).includes(id)) : f.streams });
  const status = saved.lastOk === null ? null : saved.lastOk ? "Last delivery worked." : `Last delivery failed: ${saved.lastError ?? "unknown reason"}`;
  return (
    <Panel title="Log drain" note="Forward this app's build, deploy and runtime logs to your own endpoint or a log service's HTTPS intake, as NDJSON signed with an X-V19-Signature header (HMAC-SHA256 of the body)."
      actions={saved.url && ops.canEdit && <button type="button" className="hosting-btn" disabled={busy} onClick={async () => { const r = await act({ action: "log_drain_test" }, "Test line sent."); if (r.ok) setTested(r.data?.drainDelivered ? "Delivered." : `Not delivered: ${String(r.data?.drainError ?? "unknown reason")}`); }}>Send test line</button>}>
      <div className="space-y-3">
        {ops.canEdit && <SetupAssist task="hosting_log_drain" onApply={applyAgent} />}
        <p className="text-xs text-zinc-400">{saved.url ? <>Sending to <span className="hosting-mono">{saved.url}</span>. {status}</> : "Off."}{tested && <> Test: {tested}</>}</p>
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <input className="hosting-input hosting-mono mt-0" disabled={dis} value={f.url} placeholder={saved.url ? "New https:// address (leave empty to keep)" : "https://logs.example.com/intake"} onChange={(e) => setForm({ ...f, url: e.target.value })} aria-label="Log drain address" />
          {saved.url && ops.canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={async () => keep(await act({ action: "log_drain", url: null }, "Log drain removed."))}>Remove</button>}
        </div>
        <div className="flex flex-wrap gap-3">
          {DRAIN_STREAMS.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-sm text-zinc-200"><input type="checkbox" disabled={dis} checked={f.streams.includes(s.id)} onChange={(e) => setForm({ ...f, streams: e.target.checked ? DRAIN_STREAMS.map((x) => x.id).filter((id) => id === s.id || f.streams.includes(id)) : f.streams.filter((x) => x !== s.id) })} />{s.label}</label>
          ))}
        </div>
        {secret && (
          <div className="rounded-lg border border-white/10 bg-white/4 p-3 text-xs text-amber-100">
            <p>Signing secret. Copy it now; V19 can&apos;t show it again.</p>
            <div className="mt-2 flex gap-2"><input readOnly className="hosting-input hosting-mono mt-0" value={secret} aria-label="Log drain signing secret" onFocus={(e) => e.currentTarget.select()} /><button type="button" className="hosting-btn" onClick={() => void navigator.clipboard?.writeText(secret)}>Copy</button></div>
          </div>
        )}
      </div>
      {ops.canEdit && <div className="mt-4 flex gap-2"><button type="button" className="hosting-btn hosting-btn-primary" disabled={busy || !form || !f.streams.length || (!saved.url && !f.url.trim())} onClick={() => void save()}>Save log drain</button>{form && <button type="button" className="hosting-btn hosting-btn-quiet" onClick={() => setForm(null)}>Cancel</button>}</div>}
    </Panel>
  );
}
