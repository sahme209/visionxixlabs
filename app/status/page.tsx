/**
 * Public /status page — server-rendered. No auth required.
 *
 * Renders the typed PublicStatusReport with per-component verdict
 * + overall rollup. Same source the JSON endpoint exposes so probes
 * and humans see identical state.
 */

import { PhoneCollapse } from "@/components/marketing/PhoneCollapse";
import "@/components/marketing/phone-collapse.css";
import { StatusSubscribe } from "@/components/status/StatusSubscribe";
import { StatusLiveRefresh } from "@/components/status/StatusLiveRefresh";
import type { Metadata } from "next";
import Link from "next/link";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { buildPublicStatus, componentsByUrgency, statusHeadline, statusTabTitle, type StatusVerdict } from "@/lib/status/publicStatusBuilder";
import { cache } from "react";
import { prisma } from "@/lib/db";
import { componentDailyBars, DAY_STATE_LABEL, dayElapsedHours, incidentDuration, maintenanceTimingText, uptimeSummary, uptimeWindows, uptimeWindowsText, formatUtcDay, type DayBar, type DayState } from "@/lib/status/statusHistory";
import { loadStatusHistory } from "@/lib/status/statusHistory.server";
import { PAST_INCIDENTS_UNREAD, unreadStatusNote, unreadStatusParts } from "@/lib/status/statusPageReads";
import { componentLabel, incidentImpactText, incidentStatusText, STATUS_COMPONENT_IDS } from "@/lib/status/statusComponents";
import { STATUSPAGE_PATHS, STATUSPAGE_SUMMARY_PATH } from "@/lib/status/statuspageFormat";
import { MAINTENANCE_CALENDAR_PATH } from "@/lib/status/maintenanceCalendar";
import { firstPublicUpdateText, medianFirstUpdate } from "@/lib/status/incidentRegisterCsv";
import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  XCircleIcon,
  MinusCircleIcon,
} from "@heroicons/react/24/outline";

export const dynamic = "force-dynamic";

// One status read per request, shared by the tab title and the page.
const loadReport = cache(() => buildPublicStatus());

const STATUS_DESCRIPTION = "Live V19 status: each component, measured 90-day uptime, incidents and scheduled maintenance. Measured, not promised: there is no uptime commitment.";

/** The tab title leads with the live headline, and an open tab refreshes every minute, so a background tab stays truthful. */
export async function generateMetadata(): Promise<Metadata> {
  let title = "Status — V19 | Vision XIX Labs";
  try {
    title = statusTabTitle(await loadReport());
  } catch {
    // Fall back to the plain title; the page itself says when the status could not be read.
  }
  return { ...STATUS_METADATA, title };
}

const STATUS_METADATA: Metadata = {
  description: STATUS_DESCRIPTION,
  // Lets feed readers, calendar apps and status aggregators find the machine-readable versions.
  alternates: { types: { "application/atom+xml": "/status/feed.xml", "application/json": STATUSPAGE_SUMMARY_PATH, "text/calendar": MAINTENANCE_CALENDAR_PATH } },
};

const TONE: Record<StatusVerdict, string> = {
  operational: "border-emerald-500/30 bg-emerald-500/5 text-emerald-200",
  degraded:    "border-white/30 bg-white/5 text-zinc-200",
  down:        "border-rose-500/30 bg-rose-500/6 text-rose-200",
  unknown:     "border-zinc-500/30 bg-zinc-500/4 text-zinc-300",
};

const VERDICT_LABEL: Record<StatusVerdict, string> = {
  operational: "Operational",
  degraded: "Degraded",
  down: "Down",
  unknown: "Not checked",
};

const ICON: Record<StatusVerdict, typeof CheckCircleIcon> = {
  operational: CheckCircleIcon,
  degraded:    ExclamationTriangleIcon,
  down:        XCircleIcon,
  unknown:     MinusCircleIcon,
};

const DAY_TONE: Record<DayState, string> = {
  operational: "bg-emerald-400/70",
  partial: "bg-emerald-400/35",
  degraded: "bg-zinc-300/70",
  down: "bg-rose-400/80",
  no_data: "bg-white/10",
};

type IncidentView = NonNullable<Awaited<ReturnType<typeof loadStatusHistory>>>["incidents"][number];

const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

interface MaintenanceView { id: string; title: string; body: string; status: string; components: string[]; scheduledFor: Date; scheduledUntil: Date }

/** Upcoming and in-progress maintenance windows; null when the store can't be read (never shown as "none"). */
async function loadMaintenance(): Promise<MaintenanceView[] | null> {
  try {
    const rows = await prisma.statusMaintenance.findMany({ where: { status: { in: ["scheduled", "in_progress"] } }, orderBy: { scheduledFor: "asc" }, take: 10, select: { id: true, title: true, body: true, status: true, components: true, scheduledFor: true, scheduledUntil: true } });
    return rows.map((r) => ({ ...r, components: Array.isArray(r.components) ? r.components.filter((c): c is string => typeof c === "string") : [] }));
  } catch {
    return null;
  }
}

function MaintenanceCard({ m, labels, now }: { m: MaintenanceView; labels: ReadonlyMap<string, string>; now: Date }) {
  const affected = m.components.map((c) => labels.get(c) ?? c);
  const timing = maintenanceTimingText(m.status, m.scheduledFor, m.scheduledUntil, now);
  return (
    <article id={`maintenance-${m.id}`} className="rounded-2xl border border-white/8 bg-white/2 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[15px] font-medium text-white"><Link href={`/status/maintenance/${encodeURIComponent(m.id)}`} className="hover:underline underline-offset-4">{m.title}</Link></h3>
        <span className="rounded-full border border-white/15 px-2.5 py-0.5 text-xs text-zinc-300">{m.status === "in_progress" ? "In progress" : "Scheduled"}</span>
        {timing && <span className="ml-auto text-sm font-medium tabular-nums text-white">{timing}</span>}
      </div>
      <p className="mt-1 text-xs text-zinc-400">{utc(m.scheduledFor)} to {utc(m.scheduledUntil)}{affected.length ? ` · affects ${affected.join(", ")}` : ""}</p>
      <p className="mt-3 text-sm leading-6 text-zinc-300">{m.body}</p>
    </article>
  );
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function IncidentCard({ i, labels, now }: { i: IncidentView; labels: ReadonlyMap<string, string>; now: Date }) {
  const affected = Array.isArray(i.components) ? i.components.filter((c): c is string => typeof c === "string").map((c) => labels.get(c) ?? c) : [];
  return (
    <article id={`incident-${i.id}`} className="rounded-2xl border border-white/8 bg-white/2 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[15px] font-medium text-white"><Link href={`/status/incidents/${encodeURIComponent(i.id)}`} className="hover:underline underline-offset-4">{i.title}</Link></h3>
        <span className="rounded-full border border-white/15 px-2.5 py-0.5 text-xs text-zinc-300">{incidentImpactText(i.impact)}</span>
        <span className="rounded-full border border-white/15 px-2.5 py-0.5 text-xs text-zinc-300">{incidentStatusText(i.status)}</span>
      </div>
      <p className="mt-1 text-xs text-zinc-400">
        Started {utc(i.startedAt)}{i.resolvedAt ? ` · resolved ${utc(i.resolvedAt)}` : ""} · {i.resolvedAt ? "lasted" : "ongoing for"} {incidentDuration(i.startedAt, i.resolvedAt, now)}
        {affected.length ? ` · affected ${affected.join(", ")}` : ""}
        {` · ${lowerFirst(firstPublicUpdateText(i.startedAt, i.updates))}`}
      </p>
      <ol className="mt-3 space-y-2">
        {i.updates.map((u) => <li key={u.id} className="text-sm leading-6 text-zinc-300"><span className="text-zinc-400">{utc(u.createdAt)} · {incidentStatusText(u.status)}:</span> {u.body}</li>)}
      </ol>
    </article>
  );
}

function Bars({ bars, label, now, height = "h-9" }: { bars: readonly DayBar[]; label: string; now: Date; height?: string }) {
  return (
    <div className={`flex ${height} items-stretch gap-[2px]`} role="img" aria-label={label}>
      {bars.map((b) => (
        <span key={b.date} title={`${b.date}: ${DAY_STATE_LABEL[b.state]} · ${b.checkedHours}/${dayElapsedHours(b.date, now)} hours checked${b.incidentCount ? ` · ${b.incidentCount} incident${b.incidentCount === 1 ? "" : "s"}` : ""}`} className={`flex-1 rounded-sm ${DAY_TONE[b.state]}`} />
      ))}
    </div>
  );
}

const pct = (p: number | null) => (p === null ? "no data" : `${p}%`);

export default async function StatusPage() {
  const report = await loadReport();
  const now = new Date();
  const [history, maintenanceRead] = await Promise.all([loadStatusHistory(now), loadMaintenance()]);
  const unreadNote = unreadStatusNote(unreadStatusParts({ incidents: history, maintenance: maintenanceRead }));
  const maintenance = maintenanceRead ?? [];
  const inMaintenance = new Set(maintenance.filter((m) => m.status === "in_progress").flatMap((m) => m.components));
  const summary = history ? uptimeSummary(history.bars, now) : null;
  const open = history?.incidents.filter((i) => i.status !== "resolved") ?? [];
  const past = history?.incidents.filter((i) => i.status === "resolved") ?? [];
  const firstUpdateMedian = medianFirstUpdate(history?.incidents ?? []);
  const OverallIcon = ICON[report.overall];
  const headline = statusHeadline(report);
  const labels = new Map(report.components.map((c) => [c.id, c.label] as const));

  return (
    <div className="axiom-canvas public-status-page min-h-screen text-zinc-200">
      <Navigation />
      <main className="public-status-main">
        <p className="public-feature-eyebrow">V19 · Live status</p>
        <div className="public-status-summary">
          <div className={`shrink-0 w-14 h-14 rounded-2xl border flex items-center justify-center ${TONE[report.overall]}`}>
            <OverallIcon className="h-7 w-7" />
          </div>
          <div className="min-w-0">
            <p className="mono-label mb-1">Overall</p>
            <h1 className="text-3xl md:text-4xl font-medium text-white leading-tight tracking-tight">
              {headline.title}
            </h1>
            {headline.note && <p className="mt-2 text-sm text-zinc-300">{headline.note}</p>}
            <p className="text-xs text-zinc-400 mt-3 tabular-nums">
              <StatusLiveRefresh generatedAt={report.generatedAt} label={utc(new Date(report.generatedAt))} />
            </p>
          </div>
          <a href="#status-subscribe" className="public-feature-action ml-auto !mt-0 hidden shrink-0 sm:inline-flex">Get incident updates</a>
        </div>

        {unreadNote && (
          <p role="status" className="mb-12 rounded-2xl border border-zinc-500/30 bg-zinc-500/4 p-4 text-sm leading-6 text-zinc-300">{unreadNote}</p>
        )}

        {open.length > 0 && (
          <section aria-labelledby="status-open" className="mb-12">
            <h2 id="status-open" className="text-xl font-medium mb-4">Open incidents</h2>
            <div className="space-y-3">{open.map((i) => <IncidentCard key={i.id} i={i} labels={labels} now={now} />)}</div>
          </section>
        )}

        {maintenance.length > 0 && (
          <section aria-labelledby="status-maintenance" className="mb-12">
            <h2 id="status-maintenance" className="text-xl font-medium mb-4">Scheduled maintenance</h2>
            <div className="space-y-3">{maintenance.map((m) => <MaintenanceCard key={m.id} m={m} labels={labels} now={now} />)}</div>
            <p className="mt-3 text-xs text-zinc-400">Windows start and finish on their own at the times shown. Checks keep running during maintenance, so anything they measure still shows in Components below. <a href={MAINTENANCE_CALENDAR_PATH} className="underline underline-offset-4 hover:text-white">Add these to your calendar</a>.</p>
          </section>
        )}

        <section aria-labelledby="status-components">
        <h2 id="status-components" className="scroll-mt-24 text-xl font-medium mb-6">Components</h2>
        <div className="public-status-components max-md:!gap-2.5">
          {componentsByUrgency(report.components).map((c) => {
            const CIcon = ICON[c.verdict];
            return (
              <article
                key={c.id}
                className="public-status-component max-md:!gap-3 max-md:!px-4 max-md:!py-4"
              >
                <div className={`shrink-0 w-7 h-7 md:w-8 md:h-8 rounded-lg border flex items-center justify-center ${TONE[c.verdict]}`}>
                  <CIcon className="h-4 w-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-0.5">
                    <h3 className="text-[15px] font-medium text-white tracking-tight">{c.label}</h3>
                    <span className={`text-xs font-medium border rounded-full px-2.5 py-0.5 ${TONE[c.verdict]}`}>
                      {VERDICT_LABEL[c.verdict]}
                    </span>
                    {inMaintenance.has(c.id) && <span className="text-xs border border-white/15 rounded-full px-2.5 py-0.5 text-zinc-300">In maintenance</span>}
                  </div>
                  <p className="text-sm leading-6 text-zinc-400 md:leading-7">{c.detail}</p>
                  {c.informational && <p className="text-xs text-zinc-400">Shown for information. It doesn&apos;t count toward the overall status.</p>}
                  {history && !c.informational ? (() => {
                    const cb = componentDailyBars(history.samples, history.incidents, c.id, now);
                    const cs = uptimeSummary(cb, now);
                    return cs.operationalPercent === null ? null : (
                      <div className="mt-3">
                        <Bars bars={cb} now={now} height="h-5" label={`${c.label}: daily status for the last ${cb.length} days`} />
                        <p className="mt-1 text-[11px] text-zinc-400">{uptimeWindowsText(cb, now)}</p>
                      </div>
                    );
                  })() : null}
                </div>
              </article>
            );
          })}
        </div>
        </section>

        <section aria-labelledby="status-history" className="mt-12">
          <h2 id="status-history" className="text-xl font-medium mb-2">Last 90 days</h2>
          {!history || !summary ? <p className="text-sm text-zinc-400">History is not available right now.</p> : <>
            <p className="text-sm text-zinc-400">
              {summary.operationalPercent === null ? "No hourly checks have been recorded yet." : <>{summary.partial && summary.since ? <>Since checks began on {formatUtcDay(summary.since)}: c</> : <>C</>}hecked and operational for <span className="text-white tabular-nums">{summary.operationalPercent}%</span> of hours. {summary.uncheckedHours > 0 && <>{summary.uncheckedHours} hours {summary.partial ? "since then " : ""}were not checked and are not counted as up.</>}</>}
            </p>
            <dl className="mt-4 grid grid-cols-3 gap-3 text-sm sm:max-w-md">
              {uptimeWindows(history.bars, now).map((w) => (
                <div key={w.label} className="rounded-xl border border-white/8 px-3 py-2">
                  <dt className="text-[11px] text-zinc-400">{w.label.startsWith("since") ? `S${w.label.slice(1)}` : `Last ${w.label}`}</dt>
                  <dd className="tabular-nums text-white">{pct(w.percent)}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4"><Bars bars={history.bars} now={now} label={`Daily status for the last ${history.bars.length} days`} /></div>
            <div className="mt-2 flex justify-between text-[11px] text-zinc-400"><span>90 days ago</span><span>Today</span></div>
            <p className="mt-3 text-xs text-zinc-400">The status is checked every hour from inside the service. A grey day had no checks recorded. Hours before checks began are left out of the figures; every unchecked hour since then counts against them. The 30 and 90-day figures appear once checks cover those windows.</p>
            <p className="mt-2 text-xs text-zinc-400"><a href="/status/history.csv" download className="underline underline-offset-4 hover:text-white">Download the 90-day history (CSV)</a>, day by day for the overall status and each component, with checked and unchecked hours kept apart.</p>
          </>}
        </section>

        <section aria-labelledby="status-past" className="mt-12 mb-12">
          <h2 id="status-past" className="scroll-mt-24 text-xl font-medium mb-4">Past incidents</h2>
          <p className="-mt-2 mb-4 text-xs text-zinc-400"><a href="/status/incidents.csv" download className="underline underline-offset-4 hover:text-white">Download every incident from the last 12 months (CSV)</a>, with impact, components, start and resolve times, duration, how soon the first public update went out and whether a check or a person opened it.</p>
          {past.length ? <PhoneCollapse total={past.length} noun="past incidents" limit={3}><div className="phone-collapse-items space-y-3">{past.map((i) => <IncidentCard key={i.id} i={i} labels={labels} now={now} />)}</div></PhoneCollapse> : <p className="text-sm text-zinc-400">{history ? "No incidents were published in the last 90 days." : PAST_INCIDENTS_UNREAD}</p>}
          {firstUpdateMedian ? <p className="mt-4 text-xs text-zinc-400">Median time from the start of an incident to its first public update in the last 90 days: {incidentDuration(new Date(0), new Date(firstUpdateMedian.minutes * 60_000), new Date(0))}, across {firstUpdateMedian.counted} incident{firstUpdateMedian.counted === 1 ? "" : "s"} with an update.</p> : null}
          <p className="mt-4 text-xs text-zinc-400">Each incident has its own page with the full timeline. Subscribe below to hear about new ones.</p>
        </section>

        <section aria-labelledby="status-subscribe" className="mb-12">
          <h2 id="status-subscribe" className="scroll-mt-24 text-xl font-medium mb-4">Subscribe and embed</h2>
          <p className="-mt-2 mb-3 text-[13px] text-zinc-500 md:hidden">Swipe for the feed, calendar, JSON, Statuspage format and badge.</p>
          <div tabIndex={0} aria-label="Ways to follow V19 status" className="phone-swipe grid gap-3 md:grid-cols-2">
            <div className="min-w-0 rounded-2xl border border-white/8 p-5">
              <h3 className="text-[15px] font-medium text-white">Incident emails</h3>
              <p className="mt-1 text-sm leading-6 text-zinc-400">One email when an incident opens, when it&apos;s updated and when it&apos;s resolved. You confirm first, and every email has a one-click unsubscribe.</p>
              <StatusSubscribe />
            </div>
            <div className="min-w-0 rounded-2xl border border-white/8 p-5">
              <h3 className="text-[15px] font-medium text-white">Incident feed</h3>
              <p className="mt-1 text-sm leading-6 text-zinc-400">Every incident and update, newest first, for a feed reader or a Slack or Teams feed app.</p>
              <a href="/status/feed.xml" className="mt-3 inline-block text-sm text-zinc-200 underline underline-offset-4 hover:text-white">/status/feed.xml</a>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/8 p-5">
              <h3 className="text-[15px] font-medium text-white">Maintenance calendar</h3>
              <p className="mt-1 text-sm leading-6 text-zinc-400">Every scheduled maintenance window in your own calendar, next to your changes. Subscribe once by URL in Google Calendar, Outlook or Apple Calendar; cancelled windows drop off on the next refresh.</p>
              <a href={MAINTENANCE_CALENDAR_PATH} className="mt-3 inline-block text-sm text-zinc-200 underline underline-offset-4 hover:text-white">{MAINTENANCE_CALENDAR_PATH}</a>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/8 p-5">
              <h3 className="text-[15px] font-medium text-white">JSON for your monitoring</h3>
              <p className="mt-1 text-sm leading-6 text-zinc-400">The same report as this page, per component, for an uptime checker or your own dashboard.</p>
              <Link href="/api/status" className="mt-3 inline-block text-sm text-zinc-200 underline underline-offset-4 hover:text-white">/api/status</Link>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/8 p-5">
              <h3 className="text-[15px] font-medium text-white">Status aggregators and chat apps</h3>
              <p className="mt-1 text-sm leading-6 text-zinc-400">The same status in the Statuspage v2 JSON format that status aggregators, chat integrations and vendor-monitoring tools already read. A check that could not run is reported as degraded, never as operational.</p>
              <a href={STATUSPAGE_SUMMARY_PATH} className="mt-3 inline-block text-sm text-zinc-200 underline underline-offset-4 hover:text-white">{STATUSPAGE_SUMMARY_PATH}</a>
              <p className="mt-2 text-xs leading-5 text-zinc-400">
                Also served:{" "}
                {STATUSPAGE_PATHS.filter((p) => p !== STATUSPAGE_SUMMARY_PATH).map((p, i, list) => (
                  <span key={p}>
                    <a href={p} className="underline underline-offset-4 hover:text-white">{p.replace("/status/api/v2/", "")}</a>
                    {i < list.length - 1 ? ", " : "."}
                  </span>
                ))}
              </p>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/8 p-5">
              <h3 className="text-[15px] font-medium text-white">Status badge</h3>
              <p className="mt-1 text-sm leading-6 text-zinc-400">Put the live status in a runbook, wiki or README, overall or for one component. It refreshes every minute.</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/status/badge.svg" alt="V19 status badge" width={160} height={20} className="mt-3 h-5 w-auto" />
              <pre className="mt-3 overflow-x-auto rounded-lg border border-white/8 bg-black/30 p-2 text-[11px] text-zinc-300"><code>{"[![V19 status](https://visionxixlabs.com/status/badge.svg)](https://visionxixlabs.com/status)"}</code></pre>
              <p className="mt-2 text-xs leading-5 text-zinc-400">
                Only care about one part? Add <code className="text-zinc-300">?component=</code> with{" "}
                {STATUS_COMPONENT_IDS.map((id, i, list) => (
                  <span key={id}>
                    <a href={`/status/badge.svg?component=${id}`} className="underline underline-offset-4 hover:text-white" title={componentLabel(id)}>{id}</a>
                    {i < list.length - 1 ? ", " : "."}
                  </span>
                ))}
              </p>
              <p className="mt-2 text-xs leading-5 text-zinc-400">
                Uptime badge: <a href="/status/uptime.svg" className="underline underline-offset-4 hover:text-white">/status/uptime.svg</a> shows the same measured share of hours as above, with <code className="text-zinc-300">?days=7</code>, <code className="text-zinc-300">30</code> or <code className="text-zinc-300">90</code> and the same <code className="text-zinc-300">?component=</code>. It is a measurement, not a promise.
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs text-zinc-400">There is no uptime commitment or SLA. The figures above are measured, not promised. Security and data handling are on the <Link href="/trust" className="underline underline-offset-4 hover:text-white">Trust Center</Link>.</p>
        </section>

        <div className="public-status-links">
          <p>
            <Link href="/trust" className="underline underline-offset-4 hover:text-white">Trust Center</Link>
          </p>
          <div className="flex items-center gap-4">
            <Link href="/docs/surfaces" className="hover:text-white transition-colors">Docs</Link>
            <Link href="/plans" className="hover:text-white transition-colors">Pricing</Link>
            <Link href="/changelog" className="hover:text-white transition-colors">What&apos;s new</Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
