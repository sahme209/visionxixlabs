"use client";
/**
 * V19 Hosting data surfaces: the app's Analytics tab (page views and visitors from the HTTPS proxy, no script),
 * folder deployments from `vxl host deploy`, and one-click Postgres/Redis databases with backups.
 */
import { useCallback, useEffect, useState } from "react";
import { bytesLabel } from "@/lib/hosting/hostingDatabases";
import { api, errorText, RolloutPill, StatusDot, StatusPill, timeAgo, type Tone } from "./hostingUi";
import { fmtCount, Kpi, Panel } from "./OpsTabs";
import { trackExample, type EventSummary } from "@/lib/hosting/hostingEvents";
import { formatVital, MIN_SAMPLES, speedSnippet, VITALS, type MetricSummary, type PathSummary, type Rating, type VitalName } from "@/lib/hosting/hostingVitals";

// ---------- Speed Insights ----------

interface Speed {
  range: ARange; environmentId: string; environments: Array<{ id: string; name: string; tier: string }>; origin: string; capped: boolean;
  metrics: MetricSummary[]; paths: PathSummary[]; visits: number; headline: string;
  byDevice: Record<"desktop" | "mobile", { visits: number; lcp: number | null; rating: Rating | null }>;
}
const RATING: Record<Rating, { label: string; tone: Tone }> = { good: { label: "Good", tone: "ok" }, needs_improvement: { label: "Needs improvement", tone: "warn" }, poor: { label: "Poor", tone: "bad" } };
const vital = (name: VitalName, v: number | null) => (v === null ? "—" : formatVital(name, v));

/** Core Web Vitals from real visitors: 75th percentile per metric, by device and the slowest pages first. */
export function SpeedTab({ appId }: { appId: string }) {
  const [range, setRange] = useState<ARange>("7d");
  const [envId, setEnvId] = useState<string | null>(null);
  const [data, setData] = useState<Speed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const load = useCallback(async () => {
    const r = await api<Speed>(`/api/control/hosting/apps/${appId}/speed?range=${range}${envId ? `&environmentId=${encodeURIComponent(envId)}` : ""}`);
    if (r.ok) { setData(r.data); setError(null); } else setError(errorText(r.error));
  }, [appId, range, envId]);
  useEffect(() => {
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { await load(); if (!stop) timer = setTimeout(loop, 60_000); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [load]);
  if (error && !data) return <p className="text-sm text-amber-200">{error}</p>;
  if (!data) return <div className="hosting-card h-64 animate-pulse" aria-busy="true" aria-label="Loading speed" />;
  const snippet = speedSnippet(data.origin, appId);
  const worst = data.metrics.filter((m) => m.rating && m.rating !== "good").sort((a, b) => (a.rating === "poor" ? -1 : 0) - (b.rating === "poor" ? -1 : 0))[0];
  const setup = (
    <Panel title={data.visits ? "The script" : "Measure real visits"} note="Add this tag to every page of the app (for example in the root layout). It measures how fast pages load and respond in each visitor's own browser and sends the numbers once, when the page is hidden. No cookies, no storage and nothing that identifies the visitor: only the page path, desktop or mobile, and the numbers.">
      <div className="flex flex-wrap items-center gap-2">
        <code className="hosting-mono hosting-raised min-w-0 flex-1 overflow-x-auto whitespace-nowrap px-3 py-2 text-xs text-zinc-200">{snippet}</code>
        <button type="button" className="hosting-btn text-xs" onClick={() => { void navigator.clipboard?.writeText(snippet); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy"}</button>
      </div>
      <p className="mt-2 text-xs text-zinc-500">Measurements count only from this app&apos;s own addresses (its default address and custom domains), never from previews or other sites.</p>
    </Panel>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {data.environments.length > 0 && (
          <div className="hosting-segment" role="group" aria-label="Environment">
            {data.environments.map((e) => <button key={e.id} type="button" aria-pressed={data.environmentId === e.id} onClick={() => setEnvId(e.id)}>{e.name}</button>)}
            {data.environments.length > 1 && <button type="button" aria-pressed={data.environmentId === "all"} onClick={() => setEnvId("all")}>All</button>}
          </div>
        )}
        <div className="hosting-segment ml-auto" role="group" aria-label="Time range">
          {(["24h", "7d", "30d"] as const).map((r) => <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>)}
        </div>
      </div>
      <div className="hosting-speed-headline" data-tone={worst ? RATING[worst.rating!].tone : data.metrics.some((m) => m.rating) ? "ok" : "idle"}>
        <p className="text-sm font-medium text-zinc-100" aria-live="polite">{data.headline}</p>
        <p className="mt-1 text-xs text-zinc-400">{RANGE_TEXT[range]} · {fmtCount(data.visits)} page {data.visits === 1 ? "view" : "views"} measured{data.visits ? " · each number is the 75th percentile: 3 in 4 visits were this fast or faster." : "."}{data.capped ? " Based on the newest 50,000 measurements." : ""}</p>
      </div>
      {data.visits === 0 ? setup : (
        <>
          <div className="hosting-kpis hosting-kpis-5">
            {data.metrics.map((m) => (
              <Kpi key={m.name} label={m.name} value={vital(m.name, m.p75)} tone={m.rating ? RATING[m.rating].tone : undefined}
                sub={m.rating ? `${RATING[m.rating].label} · ${Math.round((m.goodShare ?? 0) * 100)}% of visits good` : m.count ? `${m.count} of ${MIN_SAMPLES} visits needed` : "No measurements yet"} />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Panel title="Pages" note="Slowest first: pages with a poor metric, then by load time. Ids in paths are shown as :id.">
              <table className="hosting-table" aria-label="Speed by page">
                <thead><tr><th scope="col">Page</th><th scope="col" className="num">Views</th><th scope="col" className="num">LCP</th><th scope="col" className="num">INP</th><th scope="col" className="num">CLS</th></tr></thead>
                <tbody>
                  {data.paths.map((p) => (
                    <tr key={p.path}>
                      <td className="hosting-mono max-w-0 truncate" title={p.path}>{p.worst && p.worst !== "good" && <StatusDot tone={RATING[p.worst].tone} />} {p.path}</td>
                      <td className="num">{fmtCount(p.visits)}</td>
                      <td className="num">{vital("LCP", p.lcp)}</td><td className="num">{vital("INP", p.inp)}</td><td className="num">{vital("CLS", p.cls)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.paths.some((p) => p.lcp === null) && <p className="mt-2 text-xs text-zinc-500">A dash means fewer than {MIN_SAMPLES} visits measured that page.</p>}
            </Panel>
            <Panel title="Devices" note="Load time (LCP) for 3 in 4 visits.">
              <table className="hosting-table"><tbody>
                {(["desktop", "mobile"] as const).map((d) => (
                  <tr key={d}><td>{d === "desktop" ? "Desktop" : "Mobile"}</td><td className="num">{fmtCount(data.byDevice[d].visits)} views</td><td className="num">{vital("LCP", data.byDevice[d].lcp)}</td></tr>
                ))}
              </tbody></table>
            </Panel>
          </div>
          <details className="hosting-card p-4 text-xs text-zinc-400">
            <summary className="cursor-pointer text-sm text-zinc-200">What each number means</summary>
            <ul className="mt-3 space-y-1.5">
              {(Object.keys(VITALS) as VitalName[]).map((n) => <li key={n}><span className="text-zinc-200">{n}</span>, {VITALS[n].label}: {VITALS[n].what}. Good is {formatVital(n, VITALS[n].good)} or less, poor is over {formatVital(n, VITALS[n].poor)}.</li>)}
            </ul>
          </details>
          {setup}
        </>
      )}
    </div>
  );
}

// ---------- Analytics ----------

type ARange = "24h" | "7d" | "30d";
interface Counted { name: string; count: number }
interface Analytics {
  range: ARange; environmentId: string; environments: Array<{ id: string; name: string; tier: string }>;
  pageViews: number; visitors: number; viewsPerVisitor: number | null; pageViewsChange: number | null; visitorsChange: number | null;
  series: Array<{ at: string; pageViews: number; visitors: number }>;
  topPages: Counted[]; referrers: Counted[]; devices: Counted[]; browsers: Counted[]; os: Counted[];
}
const RANGE_TEXT: Record<ARange, string> = { "24h": "Last 24 hours", "7d": "Last 7 days", "30d": "Last 30 days" };
const changeText = (c: number | null) => (c === null ? "No earlier data to compare" : `${c > 0 ? "+" : ""}${c}% vs the period before`);

export function AnalyticsTab({ appId }: { appId: string }) {
  const [range, setRange] = useState<ARange>("7d");
  const [envId, setEnvId] = useState<string | null>(null);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await api<Analytics>(`/api/control/hosting/apps/${appId}/analytics?range=${range}${envId ? `&environmentId=${encodeURIComponent(envId)}` : ""}`);
    if (r.ok) { setData(r.data); setError(null); } else setError(errorText(r.error));
  }, [appId, range, envId]);
  useEffect(() => {
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { await load(); if (!stop) timer = setTimeout(loop, 60_000); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [load]);
  if (error && !data) return <p className="text-sm text-amber-200">{error}</p>;
  if (!data) return <div className="hosting-card h-64 animate-pulse" aria-busy="true" aria-label="Loading analytics" />;
  if (!data.environments.length) return <p className="text-sm text-zinc-400">This app doesn&apos;t run in an environment yet. Analytics start with the first visit after a deploy.</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="hosting-segment" role="group" aria-label="Environment">
          {data.environments.map((e) => <button key={e.id} type="button" aria-pressed={data.environmentId === e.id} onClick={() => setEnvId(e.id)}>{e.name}</button>)}
          {data.environments.length > 1 && <button type="button" aria-pressed={data.environmentId === "all"} onClick={() => setEnvId("all")}>All</button>}
        </div>
        <div className="hosting-segment ml-auto" role="group" aria-label="Time range">
          {(["24h", "7d", "30d"] as const).map((r) => <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>)}
        </div>
      </div>
      <div className="hosting-kpis">
        <Kpi label="Visitors" value={fmtCount(data.visitors)} sub={changeText(data.visitorsChange)} />
        <Kpi label="Page views" value={fmtCount(data.pageViews)} sub={changeText(data.pageViewsChange)} />
        <Kpi label="Views per visitor" value={data.viewsPerVisitor === null ? "—" : String(data.viewsPerVisitor)} sub={RANGE_TEXT[range]} />
        <Kpi label="Top source" value={data.referrers[0]?.name ?? "Direct"} sub={data.referrers[0] ? `${fmtCount(data.referrers[0].count)} visits` : "No referring sites yet"} />
      </div>
      {data.pageViews === 0 ? (
        <Panel title="No visits yet" note="Counted by your server's HTTPS proxy from each page request: no script to add, no cookies, and no IP address or browser string ever reaches V19.">
          <p className="text-sm text-zinc-400">Page views appear within a minute of the first visit to a page of this environment. Requests from bots, uptime checkers and command-line tools are left out.</p>
        </Panel>
      ) : (
        <>
          <Panel title="Visitors and page views" note={`${RANGE_TEXT[range]}, ${range === "24h" ? "by hour" : "by day"} (UTC). A visitor counts once a day.`}><VisitsChart series={data.series} range={range} /></Panel>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Top pages" note="Query strings dropped; ids and long tokens shown as :id."><Ranked rows={data.topPages} mono /></Panel>
            <Panel title="Referring sites" note="Where visitors came from, when their browser said so. Visits without one are direct."><Ranked rows={data.referrers} empty="All visits so far are direct." /></Panel>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Devices"><Ranked rows={data.devices.map((d) => ({ ...d, name: d.name[0]!.toUpperCase() + d.name.slice(1) }))} share /></Panel>
            <Panel title="Browsers"><Ranked rows={data.browsers} share /></Panel>
            <Panel title="Operating systems"><Ranked rows={data.os} share /></Panel>
          </div>
        </>
      )}
      <EventsSection appId={appId} range={range} envId={data.environmentId} />
      <p className="text-xs text-zinc-500">How it works: the server counts GET requests for HTML pages that answered successfully, from real browsers. Visitors are counted with a hash of IP address and browser plus a key that changes every day and never leaves the server, so V19 can&apos;t recognise anyone across days. Countries aren&apos;t shown yet.</p>
    </div>
  );
}

interface Events { environmentId: string; origin: string; capped: boolean; total: number; names: number; events: EventSummary[]; headline: string }

/** Custom events the app's own pages send with v19.track(): counts per name, then pages and property values. */
function EventsSection({ appId, range, envId }: { appId: string; range: ARange; envId: string }) {
  const [data, setData] = useState<Events | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const load = useCallback(async () => {
    const r = await api<Events>(`/api/control/hosting/apps/${appId}/events?range=${range}&environmentId=${encodeURIComponent(envId)}`);
    if (r.ok) { setData(r.data); setError(null); } else setError(errorText(r.error));
  }, [appId, range, envId]);
  useEffect(() => {
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { await load(); if (!stop) timer = setTimeout(loop, 60_000); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [load]);
  if (error && !data) return <Panel title="Custom events"><p className="text-sm text-amber-200">{error}</p></Panel>;
  if (!data) return <div className="hosting-card h-24 animate-pulse" aria-busy="true" aria-label="Loading custom events" />;
  const snippet = speedSnippet(data.origin, appId);
  const example = trackExample();
  const copy = (text: string) => { void navigator.clipboard?.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  const how = (
    <div className="space-y-2 text-xs text-zinc-400">
      <p>1. Add the Speed Insights tag to the app&apos;s pages once (the same tag as the Speed tab):</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="hosting-mono hosting-raised min-w-0 flex-1 overflow-x-auto whitespace-nowrap px-3 py-2 text-xs text-zinc-200">{snippet}</code>
        <button type="button" className="hosting-btn text-xs" onClick={() => copy(snippet)}>{copied ? "Copied" : "Copy"}</button>
      </div>
      <p>2. Count something wherever it happens in the page, for example after a sign-up:</p>
      <code className="hosting-mono hosting-raised block overflow-x-auto whitespace-nowrap px-3 py-2 text-xs text-zinc-200">{example}</code>
      <p>A name is up to 64 letters, numbers, spaces or _ . : / -. Up to 8 properties, each a short text (100 characters), a number or true/false. Values that look like an email address, a phone or card number, or a credential are dropped before anything is stored, as are keys named like a password or token. Only this app&apos;s own addresses count, never previews or other sites, and at most 50 events per page load.</p>
    </div>
  );
  return (
    <Panel title="Custom events" note={`${RANGE_TEXT[range]}. What the app's pages counted with v19.track(): sign-ups, checkouts, button presses.`}>
      <p className="text-sm text-zinc-200" aria-live="polite">{data.headline}{data.capped ? " Based on the newest 50,000 events." : ""}</p>
      {data.events.length > 0 && (
        <table className="hosting-table mt-3" aria-label="Custom events">
          <thead><tr><th scope="col">Event</th><th scope="col" className="num">Count</th><th scope="col" className="num">Change</th><th scope="col"><span className="sr-only">Details</span></th></tr></thead>
          <tbody>
            {data.events.map((e) => (
              <EventRowView key={e.name} e={e} open={open === e.name} onToggle={() => setOpen(open === e.name ? null : e.name)} />
            ))}
          </tbody>
        </table>
      )}
      {data.names > data.events.length && <p className="mt-2 text-xs text-zinc-500">Showing the {data.events.length} most counted of {data.names} event names.</p>}
      {data.total === 0 ? <div className="mt-3">{how}</div> : (
        <details className="mt-3"><summary className="cursor-pointer text-xs text-zinc-300">How to count an event</summary><div className="mt-2">{how}</div></details>
      )}
    </Panel>
  );
}

function EventRowView({ e, open, onToggle }: { e: EventSummary; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr>
        <td className="max-w-0 truncate font-medium text-zinc-100" title={e.name}>{e.name}</td>
        <td className="num">{fmtCount(e.count)}</td>
        <td className="num text-zinc-400">{e.change === null ? "New" : `${e.change > 0 ? "+" : ""}${e.change}%`}</td>
        <td className="text-right"><button type="button" className="hosting-btn text-xs" aria-expanded={open} onClick={onToggle}>{open ? "Hide" : "Details"}</button></td>
      </tr>
      {open && (
        <tr>
          <td colSpan={4}>
            <div className="grid gap-4 py-2 lg:grid-cols-2">
              <div><p className="mb-1 text-xs text-zinc-400">Pages</p><Ranked rows={e.pages} mono /></div>
              <div className="space-y-3">
                {e.properties.length === 0 ? <p className="text-xs text-zinc-500">No properties sent with this event.</p> : e.properties.map((p) => (
                  <div key={p.key}>
                    <p className="mb-1 text-xs text-zinc-400"><span className="hosting-mono">{p.key}</span>{p.other > 0 ? ` · ${fmtCount(p.other)} other` : ""}</p>
                    <Ranked rows={p.values} />
                  </div>
                ))}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function VisitsChart({ series, range }: { series: Analytics["series"]; range: ARange }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...series.map((p) => p.pageViews));
  const w = 100 / Math.max(series.length, 1);
  const h = hover !== null ? series[hover] : null;
  const label = (at: string) => range === "24h" ? `${at.slice(11, 16)} UTC` : new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  return (
    <div className="hosting-chart" onMouseLeave={() => setHover(null)}>
      <div className="hosting-chart-head"><span className="hosting-legend"><i data-k="2xx" />Page views</span><span className="hosting-legend"><i data-k="p95" />Visitors</span>
        <span className="ml-auto text-zinc-300">{h ? <>{label(h.at)} · <b className="text-zinc-50">{fmtCount(h.pageViews)}</b> views · {fmtCount(h.visitors)} visitors</> : <>peak {fmtCount(max)} views</>}</span></div>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="hosting-chart-svg" role="img" aria-label={`Page views and visitors, ${series.reduce((a, p) => a + p.pageViews, 0)} views in total`}>
        {[10, 20, 30].map((y) => <line key={y} x1="0" x2="100" y1={y} y2={y} className="grid" />)}
        {series.map((p, i) => {
          const vh = (p.pageViews / max) * 40, uh = (p.visitors / max) * 40;
          return (
            <g key={p.at} data-active={hover === i ? "" : undefined} onMouseEnter={() => setHover(i)}>
              <rect className="hit" x={i * w} y={0} width={w} height={40} />
              <rect data-k="2xx" x={i * w + w * 0.12} y={40 - vh} width={w * 0.38} height={vh} />
              <rect data-k="p95" x={i * w + w * 0.5} y={40 - uh} width={w * 0.38} height={uh} />
            </g>
          );
        })}
      </svg>
      <div className="hosting-chart-axis"><span>{series[0] ? label(series[0].at) : ""}</span><span>{series.length ? label(series[series.length - 1]!.at) : ""}</span></div>
    </div>
  );
}

function Ranked({ rows, mono = false, share = false, empty = "None yet." }: { rows: Counted[]; mono?: boolean; share?: boolean; empty?: string }) {
  if (!rows.length) return <p className="text-sm text-zinc-500">{empty}</p>;
  const total = rows.reduce((a, r) => a + r.count, 0);
  const top = rows[0]!.count;
  return (
    <table className="hosting-table">
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <td className={`${mono ? "hosting-mono " : ""}max-w-0 truncate`} title={r.name}>{r.name}</td>
            <td className="num">{share ? `${Math.round((r.count / total) * 100)}%` : fmtCount(r.count)}</td>
            <td className="w-1/4"><div className="hosting-meter"><span style={{ width: `${(r.count / top) * 100}%` }} /></div></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------- folder deployments (vxl host deploy) ----------

export interface UploadRow { id: string; status: string; reason: string | null; commitSha: string; pullRequestTitle: string | null; createdAt: string; removedAt: string | null; triggeredBy: string | null; url?: string | null }

export function UploadsPanel({ uploads, appSlug, selected, onSelect }: { uploads: UploadRow[]; appSlug: string; selected: string | null; onSelect: (id: string) => void }) {
  return (
    <section className="hosting-card p-4" aria-labelledby="hosting-uploads-heading">
      <h2 id="hosting-uploads-heading" className="text-sm font-medium">From the command line</h2>
      <p className="mt-1 text-xs text-zinc-400">Deploy any folder to its own HTTPS address on the preview server, with the earliest environment&apos;s variables and no secrets. The newest 5 keep running. Production still goes through Git and its gates.</p>
      <pre className="hosting-mono mt-3 overflow-x-auto rounded-md bg-black/40 p-2 text-[12px] text-zinc-200">vxl host deploy . --app {appSlug}</pre>
      {uploads.length > 0 && (
        <ul className="mt-3 space-y-2" aria-label="Folder deployments">
          {uploads.map((u) => (
            <li key={u.id} className={`rounded-lg border p-2.5 ${selected === u.id ? "border-white/20" : "border-white/[0.07]"}`}>
              <button type="button" className="block w-full text-left" onClick={() => onSelect(u.id)} aria-pressed={selected === u.id}>
                <span className="flex items-center gap-2 text-sm"><span className="truncate text-zinc-100">{u.pullRequestTitle || `folder ${u.commitSha.slice(0, 12)}`}</span><span className="ml-auto"><RolloutPill status={u.status} /></span></span>
                <span className="hosting-mono mt-1 block text-xs text-zinc-400">{u.commitSha.slice(0, 12)} · {timeAgo(u.createdAt)}{u.triggeredBy ? ` · ${u.triggeredBy}` : ""}</span>
              </button>
              {u.url && u.status === "healthy" && <a href={u.url} target="_blank" rel="noreferrer" className="hosting-mono mt-1 block truncate text-xs text-zinc-200 hover:text-white">{u.url.replace("https://", "")} ↗</a>}
              {u.status === "failed" && u.reason && <p className="mt-1 text-xs text-red-200">{u.reason}</p>}
              {u.removedAt && <p className="mt-1 text-xs text-zinc-500">Replaced by newer folder deploys; removed {timeAgo(u.removedAt)}.</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- databases ----------

interface Backup { file: string; sizeBytes: number; at: string }
export interface DatabaseRow {
  id: string; name: string; slug: string; kind: string; kindLabel: string; status: string; reason: string | null; serverId: string; serverName: string;
  environmentId: string | null; environmentName: string | null; apps: Array<{ id: string; name: string; slug: string }>; envVar: string; url: string;
  backupsEnabled: boolean; backupHourUtc: number; backupKeep: number; backups: Backup[]; lastBackupAt: string | null; lastBackupError: string | null; backupRequested: boolean;
  restoring: string | null; lastRestoreAt: string | null; lastRestoreError: string | null; createdAt: string;
}
const DB_STATUS: Record<string, { label: string; tone: Tone }> = { pending: { label: "Starting", tone: "busy" }, running: { label: "Running", tone: "ok" }, failed: { label: "Failed", tone: "bad" }, removing: { label: "Deleting", tone: "busy" } };

export function DatabasesSection({ servers, environments, apps, canEdit }: { servers: Array<{ id: string; name: string }>; environments: Array<{ id: string; name: string }>; apps: Array<{ id: string; name: string }>; canEdit: boolean }) {
  const [rows, setRows] = useState<DatabaseRow[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  const [revealed, setRevealed] = useState<{ id: string; url: string } | null>(null);
  const load = useCallback(async () => { const r = await api<{ databases: DatabaseRow[] }>("/api/control/hosting/databases"); if (r.ok) setRows(r.data.databases); }, []);
  useEffect(() => {
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { await load(); if (!stop) timer = setTimeout(loop, 10_000); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [load]);
  async function act(payload: Record<string, unknown>, done: string) {
    setBusy(true); setMessage(null);
    const r = await api<{ url?: string }>("/api/control/hosting/databases", { method: "POST", json: payload });
    setBusy(false);
    if (!r.ok) { setMessage({ text: r.message ?? errorText(r.error), tone: "warn" }); return null; }
    setMessage({ text: done, tone: "ok" }); await load(); return r.data;
  }
  return (
    <section aria-labelledby="hosting-databases-heading" id="databases">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="hosting-databases-heading" className="text-base font-medium">Databases</h2>
        {canEdit && servers.length > 0 && <button type="button" className="hosting-btn ml-auto text-xs" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>New database</button>}
      </div>
      <p className="mt-1 text-xs text-zinc-400">Postgres or Redis on one of your servers, next to your apps. Reachable only from apps on that server; linked apps get the connection URL as a variable from their next deploy. Backups stay on the server&apos;s disk.</p>
      {message && <p role="status" className={`mt-3 rounded-lg border p-3 text-sm ${message.tone === "ok" ? "border-white/10 text-zinc-200" : "border-white/10 bg-white/4 text-amber-100"}`}>{message.text}</p>}
      {adding && <NewDatabase servers={servers} environments={environments} apps={apps} busy={busy} onCreate={async (p) => { const ok = await act({ action: "create", ...p }, "Database created. The server starts it within a minute."); if (ok) setAdding(false); }} />}
      {rows === null ? <div className="hosting-card mt-3 h-20 animate-pulse" aria-busy="true" aria-label="Loading databases" /> : rows.length === 0 ? (
        <p className="mt-3 text-sm text-zinc-500">{servers.length ? "No databases yet." : "Add a server first; databases run on your own servers."}</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {rows.map((d) => <DatabaseCard key={d.id} d={d} apps={apps} canEdit={canEdit} busy={busy} act={act} revealed={revealed?.id === d.id ? revealed.url : null} onReveal={async () => { const r = await act({ action: "reveal", id: d.id }, "Connection URL shown below; this was recorded in the audit log."); if (r?.url) setRevealed({ id: d.id, url: r.url }); }} />)}
        </ul>
      )}
    </section>
  );
}

function NewDatabase({ servers, environments, apps, busy, onCreate }: { servers: Array<{ id: string; name: string }>; environments: Array<{ id: string; name: string }>; apps: Array<{ id: string; name: string }>; busy: boolean; onCreate: (p: Record<string, unknown>) => Promise<void> }) {
  const [kind, setKind] = useState<"postgres" | "redis">("postgres");
  const [name, setName] = useState("");
  const [serverId, setServerId] = useState(servers[0]?.id ?? "");
  const [environmentId, setEnvironmentId] = useState("");
  const [appIds, setAppIds] = useState<string[]>([]);
  return (
    <form className="hosting-card mt-3 grid gap-3 p-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void onCreate({ kind, name, serverId, environmentId: environmentId || null, appIds }); }}>
      <div className="hosting-segment sm:col-span-2" role="group" aria-label="Kind">
        <button type="button" aria-pressed={kind === "postgres"} onClick={() => setKind("postgres")}>Postgres 17</button>
        <button type="button" aria-pressed={kind === "redis"} onClick={() => setKind("redis")}>Redis 7</button>
      </div>
      <label className="hosting-field">Name<input className="hosting-input" required maxLength={48} value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "postgres" ? "orders" : "cache"} /></label>
      <label className="hosting-field">Server<select className="hosting-input" value={serverId} onChange={(e) => setServerId(e.target.value)}>{servers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="hosting-field">For apps in<select className="hosting-input" value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)}><option value="">Every environment on that server</option>{environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
      <fieldset className="hosting-field"><legend>Linked apps (get {kind === "postgres" ? "DATABASE_URL" : "REDIS_URL"})</legend>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">{apps.length === 0 ? <span className="text-zinc-500">No apps yet; link them later.</span> : apps.map((a) => (
          <label key={a.id} className="flex items-center gap-1.5 text-sm text-zinc-200"><input type="checkbox" checked={appIds.includes(a.id)} onChange={(e) => setAppIds((v) => e.target.checked ? [...v, a.id] : v.filter((x) => x !== a.id))} />{a.name}</label>
        ))}</div>
      </fieldset>
      <p className="text-xs text-zinc-400 sm:col-span-2">Backed up every day at 03:00 UTC, newest 7 kept on the server. Change it after creating.</p>
      <div className="sm:col-span-2"><button type="submit" disabled={busy || !name.trim() || !serverId} className="hosting-btn hosting-btn-primary">Create database</button></div>
    </form>
  );
}

function DatabaseCard({ d, apps, canEdit, busy, act, revealed, onReveal }: { d: DatabaseRow; apps: Array<{ id: string; name: string }>; canEdit: boolean; busy: boolean; act: (p: Record<string, unknown>, done: string) => Promise<unknown>; revealed: string | null; onReveal: () => void }) {
  const [editing, setEditing] = useState(false);
  const [appIds, setAppIds] = useState(d.apps.map((a) => a.id));
  const [hour, setHour] = useState(d.backupHourUtc);
  const [keep, setKeep] = useState(d.backupKeep);
  const [enabled, setEnabled] = useState(d.backupsEnabled);
  const status = DB_STATUS[d.status] ?? { label: d.status, tone: "idle" as Tone };
  const running = d.status === "running";
  return (
    <li className="hosting-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-zinc-50">{d.name}</span>
        <span className="hosting-pill py-0 text-[12px]">{d.kindLabel}</span>
        <StatusPill label={status.label} tone={status.tone} live={status.tone === "busy"} />
        <span className="text-xs text-zinc-400">{d.serverName}{d.environmentName ? ` · ${d.environmentName} only` : ""}</span>
        {canEdit && (
          <span className="ml-auto flex flex-wrap gap-2">
            <button type="button" className="hosting-btn text-xs" disabled={busy || !running || d.backupRequested} onClick={() => void act({ action: "backup", id: d.id }, "Backup asked for. It starts within a few seconds.")}>{d.backupRequested ? "Backing up…" : "Back up now"}</button>
            <button type="button" className="hosting-btn text-xs" disabled={busy} onClick={onReveal}>Show connection URL</button>
            <button type="button" className="hosting-btn text-xs" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>Settings</button>
          </span>
        )}
      </div>
      {d.status === "failed" && d.reason && <p className="mt-2 text-xs text-red-200">{d.reason}</p>}
      <p className="hosting-mono mt-2 break-all text-xs text-zinc-300">{revealed ?? d.url}</p>
      <p className="mt-1 text-xs text-zinc-400">{d.apps.length ? <>Linked to {d.apps.map((a) => a.name).join(", ")} as <span className="hosting-mono">{d.envVar}</span> (from each app&apos;s next deploy).</> : "Not linked to any app yet."}</p>
      <div className="mt-3 border-t border-white/[0.07] pt-3">
        <p className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <StatusDot tone={d.lastBackupError ? "warn" : d.lastBackupAt ? "ok" : "idle"} />
          {d.backupsEnabled ? `Daily backup at ${String(d.backupHourUtc).padStart(2, "0")}:00 UTC, newest ${d.backupKeep} kept` : "Scheduled backups off"}
          {d.lastBackupAt && <span>· last {timeAgo(d.lastBackupAt)}</span>}
          {d.lastBackupError && <span className="text-amber-200">· last attempt failed: {d.lastBackupError}</span>}
          {d.restoring && <span className="text-amber-200">· restoring {d.restoring}…</span>}
          {d.lastRestoreError && !d.restoring && <span className="text-amber-200">· restore failed: {d.lastRestoreError}</span>}
          {d.lastRestoreAt && !d.restoring && !d.lastRestoreError && <span>· restored {timeAgo(d.lastRestoreAt)}</span>}
        </p>
        {d.backups.length > 0 && (
          <table className="hosting-table mt-2">
            <thead><tr><th scope="col">Backup</th><th scope="col" className="num">Size</th><th scope="col">Taken</th><th scope="col"><span className="sr-only">Restore</span></th></tr></thead>
            <tbody>
              {d.backups.map((b) => (
                <tr key={b.file}>
                  <td className="hosting-mono">{b.file}</td><td className="num">{bytesLabel(b.sizeBytes)}</td><td>{timeAgo(b.at)}</td>
                  <td className="text-right">{canEdit && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy || !running || Boolean(d.restoring)} onClick={() => { if (window.confirm(`Restore ${d.name} from ${b.file}? Everything written since then is replaced.`)) void act({ action: "restore", id: d.id, file: b.file }, "Restore asked for. Apps may see errors for a few seconds while it runs."); }}>Restore</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && canEdit && (
        <div className="mt-3 grid gap-3 border-t border-white/[0.07] pt-3 sm:grid-cols-2">
          <fieldset className="hosting-field sm:col-span-2"><legend>Linked apps</legend>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">{apps.map((a) => (
              <label key={a.id} className="flex items-center gap-1.5 text-sm text-zinc-200"><input type="checkbox" checked={appIds.includes(a.id)} onChange={(e) => setAppIds((v) => e.target.checked ? [...v, a.id] : v.filter((x) => x !== a.id))} />{a.name}</label>
            ))}</div>
          </fieldset>
          <label className="flex items-center gap-2 text-sm text-zinc-200"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />Daily backups</label>
          <label className="hosting-field">Hour (UTC)<input type="number" min={0} max={23} className="hosting-input" value={hour} onChange={(e) => setHour(Number(e.target.value))} /></label>
          <label className="hosting-field">Backups to keep<input type="number" min={1} max={30} className="hosting-input" value={keep} onChange={(e) => setKeep(Number(e.target.value))} /></label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button type="button" className="hosting-btn hosting-btn-primary text-xs" disabled={busy} onClick={() => void act({ action: "update", id: d.id, appIds, backupsEnabled: enabled, backupHourUtc: hour, backupKeep: keep }, "Saved. Linked apps get the URL from their next deploy.").then(() => setEditing(false))}>Save</button>
            <button type="button" className="hosting-btn hosting-btn-quiet ml-auto text-xs text-red-200" disabled={busy} onClick={() => { const typed = window.prompt(`Delete ${d.name}? Its data and every backup on the server are deleted. Type the name to confirm.`); if (typed !== null) void act({ action: "delete", id: d.id, confirmName: typed }, "Deleting. The server removes it within a minute."); }}>Delete database</button>
          </div>
        </div>
      )}
    </li>
  );
}

// ---------- Usage ----------

type URange = "7d" | "30d" | "90d";
type UTotals = { requests: number; bytesOut: number; status4xx: number; status5xx: number };
interface Usage {
  range: URange;
  days: Array<UTotals & { day: string }>;
  totals: UTotals & { errorRate: number | null; deploys: number; failedDeploys: number; buildSeconds: number; builds: number };
  previous: { requests: number; bytesOut: number } | null;
  groups: Array<UTotals & { key: string; name: string; deploys: number; buildSeconds: number }>;
  countedSince: string | null;
  sentence: string;
  month: { from: string; meters: MonthMeterView[] } | null;
}
type MonthMeterView = { metric: "requests" | "data"; used: number; limit: number | null; share: number | null; pace: number | null; paceShare: number | null; tone: "ok" | "warn" | "bad" | "idle"; sentence: string };
const U_RANGE_TEXT: Record<URange, string> = { "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days" };
const pct = (v: number | null) => (v === null ? "—" : v === 0 ? "0%" : v < 0.001 ? "<0.1%" : `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`);
const minutes = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.round(s / 60).toLocaleString()} min`);
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

/** Like Vercel's Usage page: what the app served and how much it was deployed, by day and by environment. Never a price. */
export function UsageTab({ appId, onSetLimits }: { appId: string; onSetLimits?: () => void }) {
  const [range, setRange] = useState<URange>("30d");
  const [data, setData] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await api<Usage>(`/api/control/hosting/apps/${appId}/usage?range=${range}`);
    if (r.ok) { setData(r.data); setError(null); } else setError(errorText(r.error));
  }, [appId, range]);
  useEffect(() => {
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { await load(); if (!stop) timer = setTimeout(loop, 60_000); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [load]);
  if (error && !data) return <p className="text-sm text-zinc-300">{error}</p>;
  if (!data || data.range !== range) return <div className="hosting-card h-64 animate-pulse" aria-busy="true" aria-label="Loading usage" />;
  const t = data.totals;
  const change = (now: number, before: number | undefined) => {
    if (!data.previous || before === undefined || before <= 0) return null;
    const c = (now - before) / before;
    return Math.abs(c) < 0.05 ? "about the same as before" : `${c > 0 ? "up" : "down"} ${Math.round(Math.abs(c) * 100)}% on the period before`;
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-xs text-zinc-400">V19 doesn&apos;t bill for this: the app runs on your own servers.</p>
        <div className="hosting-segment ml-auto" role="group" aria-label="Time range">
          {(["7d", "30d", "90d"] as const).map((r) => <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>)}
        </div>
      </div>
      <div className="hosting-speed-headline" data-tone={t.errorRate !== null && t.errorRate >= 0.05 ? "bad" : t.errorRate !== null && t.errorRate >= 0.01 ? "warn" : t.requests || t.deploys ? "ok" : "idle"}>
        <p className="text-sm font-medium text-zinc-100" aria-live="polite">{data.sentence}</p>
        <p className="mt-1 text-xs text-zinc-400">{U_RANGE_TEXT[range]}, by UTC day.{data.countedSince ? ` Counted from ${dayLabel(data.countedSince)}; days before that show nothing because nothing was counted yet, not because there was no traffic.` : ""}</p>
      </div>
      <div className="hosting-kpis hosting-kpis-5">
        <Kpi label="Requests" value={fmtCount(t.requests)} sub={change(t.requests, data.previous?.requests) ?? `${fmtCount(Math.round(t.requests / data.days.length))} a day on average`} />
        <Kpi label="Data sent" value={bytesLabel(t.bytesOut)} sub={change(t.bytesOut, data.previous?.bytesOut) ?? "Responses to visitors"} />
        <Kpi label="Server errors" value={pct(t.errorRate)} tone={t.errorRate === null ? undefined : t.errorRate >= 0.05 ? "bad" : t.errorRate >= 0.01 ? "warn" : "ok"} sub={`${fmtCount(t.status5xx)} 5xx · ${fmtCount(t.status4xx)} 4xx`} />
        <Kpi label="Deploys" value={fmtCount(t.deploys)} tone={t.failedDeploys ? "warn" : undefined} sub={t.failedDeploys ? `${t.failedDeploys} failed` : t.deploys ? "None failed" : "None in this period"} />
        <Kpi label="Build time" value={t.builds ? minutes(t.buildSeconds) : "—"} sub={t.builds ? `${t.builds} ${t.builds === 1 ? "build" : "builds"} on your servers · ${minutes(t.buildSeconds / t.builds)} each` : "Only Dockerfile builds are timed"} />
      </div>
      {data.month && <ThisMonth month={data.month} onSetLimits={onSetLimits} />}
      <Panel title="Requests by day" note="Each bar is one UTC day; the red part is server errors (5xx). Hover a day for its numbers."><UsageChart days={data.days} /></Panel>
      <Panel title="By environment" note="Previews are every pull request preview, folder upload and release address together.">
        {data.groups.length ? (
          <table className="hosting-table" aria-label="Usage by environment">
            <thead><tr><th scope="col">Environment</th><th scope="col" className="num">Requests</th><th scope="col" className="num">Data sent</th><th scope="col" className="num">5xx</th><th scope="col" className="num">Deploys</th><th scope="col" className="num">Build time</th></tr></thead>
            <tbody>
              {data.groups.map((g) => (
                <tr key={g.key}>
                  <td>{g.name}</td>
                  <td className="num">{fmtCount(g.requests)}{t.requests > 0 && g.requests > 0 && <span className="text-zinc-500"> · {Math.round((g.requests / t.requests) * 100)}%</span>}</td>
                  <td className="num">{bytesLabel(g.bytesOut)}</td>
                  <td className="num">{fmtCount(g.status5xx)}</td>
                  <td className="num">{fmtCount(g.deploys)}</td>
                  <td className="num">{g.buildSeconds ? minutes(g.buildSeconds) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="cockpit-empty-line">No environment hosts this app yet.</p>}
      </Panel>
    </div>
  );
}

/** This calendar month (UTC) against the limits, with where it is heading at the current pace. */
function ThisMonth({ month, onSetLimits }: { month: NonNullable<Usage["month"]>; onSetLimits?: () => void }) {
  const anyLimit = month.meters.some((m) => m.limit !== null);
  const label = new Date(`${month.from}T00:00:00Z`).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <Panel title={`This month · ${label}`}
      note={anyLimit ? "All environments and previews together, against the limits you set. You hear about it at 50%, 75% and 100%; nothing is ever stopped or slowed." : "All environments and previews together. Set a monthly limit to hear about it at 50%, 75% and 100%; nothing is ever stopped or slowed."}
      actions={onSetLimits && <button type="button" className="hosting-btn hosting-btn-quiet text-xs" onClick={onSetLimits}>{anyLimit ? "Change limits" : "Set a monthly limit"}</button>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {month.meters.map((m) => {
          const fill = m.share === null ? 0 : Math.min(m.share, 1);
          const paceAt = m.paceShare === null ? null : Math.min(m.paceShare, 1);
          return (
            <div key={m.metric} className="hosting-month" data-tone={m.tone}>
              <p className="hosting-eyebrow">{m.metric === "requests" ? "Requests" : "Data sent"}</p>
              <p className="mt-1 text-lg font-medium text-zinc-50">{m.metric === "requests" ? fmtCount(m.used) : bytesLabel(m.used)}{m.limit !== null && <span className="text-sm font-normal text-zinc-400"> of {m.metric === "requests" ? fmtCount(m.limit) : bytesLabel(m.limit)}</span>}</p>
              {m.limit !== null && (
                <div className="hosting-month-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((m.share ?? 0) * 100)} aria-label={`${m.metric === "requests" ? "Requests" : "Data sent"} this month, share of the limit`}>
                  <span className="used" style={{ width: `${fill * 100}%` }} />
                  {paceAt !== null && paceAt > fill && <span className="pace" style={{ left: `${fill * 100}%`, width: `${(paceAt - fill) * 100}%` }} />}
                  {[50, 75].map((s) => <i key={s} style={{ left: `${s}%` }} />)}
                </div>
              )}
              <p className="mt-2 text-xs text-zinc-400">{m.sentence}</p>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

function UsageChart({ days }: { days: Usage["days"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => d.requests));
  const w = 100 / Math.max(days.length, 1);
  const h = hover !== null ? days[hover] : null;
  return (
    <div className="hosting-chart hosting-usage-chart" onMouseLeave={() => setHover(null)}>
      <div className="hosting-chart-head"><span className="hosting-legend"><i data-k="2xx" />Requests</span><span className="hosting-legend"><i data-k="5xx" />Server errors</span>
        <span className="ml-auto text-zinc-300">{h ? <>{dayLabel(h.day)} · <b className="text-zinc-50">{fmtCount(h.requests)}</b> requests · {bytesLabel(h.bytesOut)} · {fmtCount(h.status5xx)} 5xx</> : <>busiest day {fmtCount(max === 1 && !days.some((d) => d.requests) ? 0 : max)}</>}</span></div>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="hosting-chart-svg" role="img" aria-label={`Requests by day, ${days.reduce((a, d) => a + d.requests, 0)} in total`}>
        {[10, 20, 30].map((y) => <line key={y} x1="0" x2="100" y1={y} y2={y} className="grid" />)}
        {days.map((d, i) => {
          const rh = (d.requests / max) * 40, eh = (Math.min(d.status5xx, d.requests) / max) * 40;
          return (
            <g key={d.day} data-active={hover === i ? "" : undefined} onMouseEnter={() => setHover(i)}>
              <rect className="hit" x={i * w} y={0} width={w} height={40} />
              <rect data-k="2xx" x={i * w + w * 0.15} y={40 - rh} width={w * 0.7} height={Math.max(rh - eh, 0)} />
              {eh > 0 && <rect data-k="5xx" x={i * w + w * 0.15} y={40 - eh} width={w * 0.7} height={eh} />}
            </g>
          );
        })}
      </svg>
      <div className="hosting-chart-axis"><span>{days[0] ? dayLabel(days[0].day) : ""}</span><span>{days.length ? dayLabel(days[days.length - 1]!.day) : ""}</span></div>
    </div>
  );
}
