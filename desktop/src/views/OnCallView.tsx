/**
 * Tickets → On-call. Built around what the person needs next:
 *   1. If you're being paged, that page fills the top: what broke, the change that caused it, who it moves
 *      to and a live countdown, with Acknowledge right under your eye (it acts instantly, then confirms).
 *   2. Who is on call: one strip per schedule showing the next days, your shifts marked, with
 *      "I'll cover" for 1, 4 or 8 hours or the rest of the shift, and "Hand back" for a shift you covered.
 *   3. Next 14 days: stretches where a critical or high page would reach nobody, or only a later step,
 *      as the schedules stand now (a forecast, never a promise; unreadable is said).
 *   4. Other open pages and recently closed ones.
 * Data and rules are shared with the cockpit's On-call page (lib/onCall/onCallHttp.ts). Schedules and
 * escalation are set up in the cockpit, linked here. The view says how fresh it is and refreshes on focus.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { desktopClient, type OnCallData, type OnCallPageRead } from "../lib/desktopClient";
import { openCockpitPage } from "../lib/cockpitLinks";
import { CraftEmpty } from "../components/CraftEmpty";
import { Notice } from "../components/Notice";
import {
  COVER_HOURS_CHOICES, ON_CALL_ERRORS, formatAgo, formatCountdown, formatOnCallWindow, nextStepWords, pageStatusLabel, scheduleStrip, severityLabel,
} from "../../../lib/onCall/onCallPresentation";
import { coverageGapLine } from "../../../lib/onCall/coverageAttention";

const REFRESH_MS = 30_000;
/** Older than this and the view says plainly that it's showing old data. */
const STALE_MS = 90_000;
const errorText = (code: string) => ON_CALL_ERRORS[code] ?? "On-call couldn't be read. Try again.";
type Schedule = OnCallData["schedules"][number];

export function OnCallView({ active, revision, subTabs }: { active: boolean; revision?: unknown; subTabs?: ReactNode }) {
  const [data, setData] = useState<OnCallData | null>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [loadedAt, setLoadedAt] = useState<number>();
  const [clock, setClock] = useState(() => Date.now());
  /** Pages acknowledged here but not yet confirmed by a refresh (shown as acknowledged straight away). */
  const [acked, setAcked] = useState<ReadonlySet<string>>(new Set());

  const load = useCallback(async () => {
    const r = await desktopClient.getOnCall();
    if (r.ok) { setData(r.data); setError(undefined); setLoadedAt(Date.now()); setAcked(new Set()); }
    else { setError(errorText(r.error)); setData(current => current ?? null); }
  }, []);
  useEffect(() => {
    if (!active) return;
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", onFocus); };
  }, [active, revision, load]);
  // One-second tick for countdowns and "updated … ago"; only while the view is showing.
  useEffect(() => {
    if (!active) return;
    const tick = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [active]);

  const name = useCallback((id: string | null | undefined) => (id ? data?.members.find(m => m.id === id)?.name ?? "A former member" : "Nobody"), [data]);
  const firstName = (id: string | null | undefined) => name(id).split(" ")[0];

  const acknowledge = async (page: OnCallPageRead) => {
    setBusy(page.id);
    setAcked(current => new Set(current).add(page.id));
    const r = await desktopClient.acknowledgeOnCallPage(page.id);
    setBusy(undefined);
    if (!r.ok) setAcked(current => { const next = new Set(current); next.delete(page.id); return next; });
    setNotice(r.ok ? "Acknowledged. Escalation stopped. Resolve the incident in Tickets once it's fixed." : errorText(r.error));
    await load();
  };
  const escalateNow = async (page: OnCallPageRead) => {
    setBusy(`escalate:${page.id}`);
    const r = await desktopClient.escalateOnCallPage(page.id);
    setBusy(undefined);
    setNotice(r.ok ? `Sent on to ${r.data.userIds.map(name).join(", ") || "the next step"}. It still pages you until someone acknowledges.` : errorText(r.error));
    await load();
  };
  const reassign = async (page: OnCallPageRead, toUserId: string) => {
    setBusy(`reassign:${page.id}`);
    const r = await desktopClient.reassignOnCallPage(page.id, toUserId);
    setBusy(undefined);
    setNotice(r.ok ? `Handed to ${name(toUserId)}, who is being paged now. If they don't acknowledge, escalation carries on.` : errorText(r.error));
    await load();
  };
  const cover = async (schedule: Schedule, until: string, label: string) => {
    setBusy(`cover:${schedule.id}`);
    const r = await desktopClient.coverOnCallShift(schedule.id, until);
    setBusy(undefined);
    setNotice(r.ok ? `You're on call for ${schedule.name} ${label}.${r.data.replacedUserId ? ` ${name(r.data.replacedUserId)} won't be paged until then${r.data.emailed ? " and was told by email" : ""}.` : ""}` : errorText(r.error));
    await load();
  };
  const handBack = async (schedule: Schedule, overrideId: string) => {
    setBusy(`release:${overrideId}`);
    const r = await desktopClient.releaseOnCallCover(overrideId);
    setBusy(undefined);
    setNotice(r.ok ? `Handed back. ${schedule.name} follows its rotation again.` : errorText(r.error));
    await load();
  };

  const mine = useMemo(() => data?.myPages.filter(p => !acked.has(p.id)) ?? [], [data, acked]);
  const others = data?.pages.filter(p => p.status !== "resolved" && !mine.some(m => m.id === p.id)) ?? [];
  const closed = data?.pages.filter(p => p.status === "resolved").slice(0, 5) ?? [];
  const age = loadedAt ? clock - loadedAt : 0;

  return <section aria-label="On-call" className="studio-tickets">
    <header className="studio-tickets-heading">
      <div><h1>On-call</h1><p>Who is on call, and pages for deployment incidents. Each page names the change that caused it.</p></div>
      <div className="studio-ticket-header-actions">
        {loadedAt && <span className="oncall-fresh" data-stale={age > STALE_MS || (error && data) ? "true" : undefined} role="status" aria-live="polite">
          {error && data ? `Couldn't refresh · showing what V19 knew ${formatAgo(age)}` : age > STALE_MS ? `Updated ${formatAgo(age)}` : `Live · updated ${formatAgo(age)}`}
          {(error && data) || age > STALE_MS ? <button type="button" className="oncall-link" onClick={() => void load()}>Refresh</button> : null}
        </span>}
        <button type="button" className="btn-secondary btn-quiet" onClick={() => void openCockpitPage("/control/on-call")}>{data?.canManage ? "Set up schedules and escalation" : "Open in the cockpit"}<ExternalLink aria-hidden="true" size={13}/></button>
      </div>
    </header>
    {subTabs}
    {notice && <p role="status" className="mt-3 text-xs text-zinc-300">{notice}</p>}
    {error && !data && <Notice onRetry={() => void load()}>{error}</Notice>}
    {data === undefined && !error && <p className="mt-4 text-xs text-zinc-400">Loading on-call…</p>}
    {data && <div className="mt-4 space-y-6 overflow-y-auto pb-6">
      {!data.pagingEnabled && <p className="text-xs text-zinc-400">Paging is switched off on this V19 server. Nobody is paged until it's switched back on.</p>}

      {mine.map(page => <PagingHero key={page.id} page={page} name={name} now={clock} busy={busy === page.id} onAcknowledge={acknowledge} members={data.members.filter(m => m.id !== data.me)} acting={busy === `escalate:${page.id}` || busy === `reassign:${page.id}`} onEscalate={escalateNow} onReassign={reassign} />)}

      <section aria-labelledby="oncall-now" className="space-y-3">
        <h2 id="oncall-now" className="text-sm font-medium text-zinc-100">Who is on call</h2>
        {data.schedules.length === 0
          ? <p className="text-xs text-zinc-400">No on-call schedules yet. {data.canManage ? "Set one up in the cockpit, then an escalation policy that pages it." : "An owner or admin sets them up in the cockpit."}</p>
          : data.schedules.map(s => <ShiftRail key={s.id} schedule={s} me={data.me} serverNow={data.now} name={name} firstName={firstName} busy={busy} onCover={cover} onHandBack={handBack} />)}
      </section>

      {data.coverage !== undefined && <CoverageAhead coverage={data.coverage} timeZone={data.schedules[0]?.timeZone ?? "UTC"} canManage={data.canManage} />}

      <div className="oncall-pair">
        <section aria-labelledby="oncall-open" className="space-y-2">
          <h2 id="oncall-open" className="text-sm font-medium text-zinc-100">Open pages</h2>
          {others.length === 0
            ? (mine.length ? <p className="text-xs text-zinc-400">No other pages are open.</p> : <CraftEmpty figure="tickets" title="Nothing is paging right now">{data.policies.length ? "When a deployment incident opens at a severity your escalation policy covers, the person on call is paged here, as a notification and by email." : "No escalation policy yet, so incidents don't page anyone. An owner or admin adds one in the cockpit."}</CraftEmpty>)
            : others.map(page => <PageCard key={page.id} page={page} acked={acked.has(page.id)} name={name} now={clock} busy={busy === page.id} onAcknowledge={acknowledge} />)}
        </section>
        {closed.length > 0 && <section aria-labelledby="oncall-closed" className="space-y-2">
          <h2 id="oncall-closed" className="text-sm font-medium text-zinc-100">Recently closed</h2>
          {closed.map(page => <PageCard key={page.id} page={page} acked={false} name={name} now={clock} busy={false} onAcknowledge={acknowledge} />)}
        </section>}
      </div>
    </div>}
  </section>;
}

function PagingHero({ page, name, now, busy, onAcknowledge, members, acting, onEscalate, onReassign }: {
  page: OnCallPageRead; name: (id: string | null | undefined) => string; now: number; busy: boolean; onAcknowledge: (page: OnCallPageRead) => void;
  members: OnCallData["members"]; acting: boolean; onEscalate: (page: OnCallPageRead) => void; onReassign: (page: OnCallPageRead, toUserId: string) => void;
}) {
  const started = Date.parse(page.triggeredAt);
  return <article className="oncall-hero" aria-labelledby={`hero-${page.id}`} data-severity={page.incident?.severity ?? "unknown"}>
    <p className="oncall-hero-kicker"><span className="oncall-hero-pulse" aria-hidden="true" />You're being paged · {severityLabel(page.incident?.severity)} · {Number.isFinite(started) ? `started ${formatAgo(now - started)}` : ""}</p>
    <h2 id={`hero-${page.id}`} className="oncall-hero-title">{page.incident?.title ?? "A deployment incident"}</h2>
    <p className="oncall-hero-cause">Caused by: {page.cause?.label ?? "the linked change wasn't recorded for this incident"}</p>
    {page.incident?.summary && <p className="oncall-hero-summary">{page.incident.summary}</p>}
    <div className="oncall-hero-actions">
      <button type="button" className="btn-primary oncall-hero-ack" disabled={busy} onClick={() => onAcknowledge(page)}>{busy ? "Acknowledging…" : "Acknowledge"}</button>
      <span className="oncall-hero-next">{nextStepWords(page, name, now)}</span>
    </div>
    {(page.canEscalate || page.canReassign) && <div className="oncall-hero-pass" role="group" aria-label="Can't take it?">
      <span>Can't take it?</span>
      {page.canEscalate && <button type="button" className="btn-secondary btn-quiet" disabled={acting || busy} onClick={() => onEscalate(page)}>Escalate now</button>}
      {page.canReassign && members.length > 0 && <select aria-label="Hand this page to someone" className="oncall-hero-select" disabled={acting || busy} value="" onChange={e => { if (e.target.value) onReassign(page, e.target.value); }}>
        <option value="">Hand to…</option>
        {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>}
    </div>}
  </article>;
}

function ShiftRail({ schedule: s, me, serverNow, name, firstName, busy, onCover, onHandBack }: {
  schedule: Schedule; me: string; serverNow: string; name: (id: string | null | undefined) => string; firstName: (id: string | null | undefined) => string; busy?: string;
  onCover: (s: Schedule, until: string, label: string) => void; onHandBack: (s: Schedule, overrideId: string) => void;
}) {
  const { hours, rotation, covering } = scheduleStrip(s, serverNow);
  const myCover = s.overrides.find(o => o.userId === me && o.canRelease !== false && Date.parse(o.startsAt) <= Date.parse(serverNow));
  const myNext = [...s.next].find(n => n.userId === me);
  const imOn = s.now.userId === me;
  const canCover = s.canCover !== false && !imOn && s.now.source !== "nobody";
  const plus = (h: number) => new Date(Date.parse(serverNow) + h * 3_600_000).toISOString();
  const coverBusy = busy === `cover:${s.id}`;

  return <article className="oncall-rail" aria-label={`${s.name} on-call schedule`} data-me={imOn ? "true" : undefined}>
    <div className="oncall-rail-head">
      <div>
        <p className="oncall-rail-name">{s.name}</p>
        <p className="oncall-rail-now">{s.now.userId ? <>{name(s.now.userId)}{imOn ? " (you)" : ""}</> : s.now.source === "not_started" ? "Rotation hasn't started" : "Nobody"}
          <span>{s.now.until ? ` until ${formatOnCallWindow(s.now.until, s.timeZone)}` : ""}{s.now.source === "override" ? " · covering" : ""}</span></p>
        {!imOn && myNext && <p className="oncall-rail-mine">Your next shift starts in {formatCountdown(Date.parse(myNext.from) - Date.parse(serverNow))}</p>}
      </div>
      <div className="oncall-rail-actions">
        {myCover && <button type="button" className="btn-secondary" disabled={busy === `release:${myCover.id}`} onClick={() => onHandBack(s, myCover.id)}>{busy === `release:${myCover.id}` ? "Handing back…" : "Hand back"}</button>}
        {canCover && <div role="group" aria-label={`Cover ${s.name} yourself`} className="oncall-cover">
          <span>I'll cover</span>
          {COVER_HOURS_CHOICES.map(h => <button key={h} type="button" className="btn-secondary btn-quiet" disabled={coverBusy} onClick={() => onCover(s, plus(h), `for the next ${h} h`)}>{h} h</button>)}
          {s.now.until && <button type="button" className="btn-secondary btn-quiet" disabled={coverBusy} onClick={() => onCover(s, s.now.until!, `until ${formatOnCallWindow(s.now.until, s.timeZone)}`)}>Rest of shift</button>}
        </div>}
      </div>
    </div>
    <div className="oncall-strip" role="img" aria-label={`Next ${hours / 24} days: ${rotation.map(r => `${name(r.userId)} from ${formatOnCallWindow(r.from, s.timeZone)}`).join("; ") || "no shifts"}${covering.length ? `; covers: ${covering.map(c => `${name(c.userId)} from ${formatOnCallWindow(c.from, s.timeZone)} to ${formatOnCallWindow(c.until, s.timeZone)}`).join("; ")}` : ""}`}>
      {rotation.map(seg => <span key={`r-${seg.from}`} className="oncall-seg" data-me={seg.userId === me ? "true" : undefined} style={{ left: `${seg.left}%`, width: `${seg.width}%` }} title={`${name(seg.userId)} · ${formatOnCallWindow(seg.from, s.timeZone)} to ${formatOnCallWindow(seg.until, s.timeZone)}`}>{seg.width > 9 ? firstName(seg.userId) : ""}</span>)}
      {covering.map(seg => <span key={`c-${seg.id ?? seg.from}`} className="oncall-seg oncall-seg-cover" data-me={seg.userId === me ? "true" : undefined} style={{ left: `${seg.left}%`, width: `${Math.max(seg.width, 0.8)}%` }} title={`${name(seg.userId)} covers · ${formatOnCallWindow(seg.from, s.timeZone)} to ${formatOnCallWindow(seg.until, s.timeZone)}`}>{seg.width > 9 ? firstName(seg.userId) : ""}</span>)}
      <i className="oncall-strip-now" aria-hidden="true" />
    </div>
    <p className="oncall-strip-scale" aria-hidden="true"><span>Now</span><span>{hours === 72 ? "In 3 days" : "In 7 days"}</span></p>
  </article>;
}

function PageCard({ page, acked, name, now, busy, onAcknowledge }: { page: OnCallPageRead; acked: boolean; name: (id: string | null | undefined) => string; now: number; busy: boolean; onAcknowledge: (page: OnCallPageRead) => void }) {
  const status = acked ? "acknowledged" : page.status;
  const next = acked ? null : nextStepWords(page, name, now);
  return <article className="oncall-page rounded-lg border border-white/10 p-3 text-xs" data-status={status}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <p className="font-medium text-zinc-100">{page.incident?.title ?? "Incident removed"}</p>
      {page.canAcknowledge && !acked && <button type="button" className="btn-primary" disabled={busy} onClick={() => onAcknowledge(page)}>{busy ? "Acknowledging…" : "Acknowledge"}</button>}
    </div>
    <p className="mt-1 text-zinc-400">{severityLabel(page.incident?.severity)} · {pageStatusLabel(status)} · started {formatOnCallWindow(page.triggeredAt)}{status === "triggered" && page.currentUserIds.length ? ` · paging ${page.currentUserIds.map(name).join(", ")}` : ""}{page.acknowledgedByUserId ? ` · acknowledged by ${name(page.acknowledgedByUserId)}` : ""}</p>
    <p className="mt-1 text-zinc-300">Caused by: {page.cause?.label ?? "not recorded for this incident"}</p>
    {next && <p className="mt-1 text-zinc-500">{next}.</p>}
  </article>;
}

/** Next 14 days: where a critical or high page would reach nobody, or only a later step. Read-only; fixed in the cockpit. */
function CoverageAhead({ coverage, timeZone, canManage }: { coverage: OnCallData["coverage"]; timeZone: string; canManage: boolean }) {
  if (coverage === null) return <section aria-labelledby="oncall-ahead" className="space-y-1">
    <h2 id="oncall-ahead" className="text-sm font-medium text-zinc-100">Next 14 days</h2>
    <p className="text-xs text-zinc-400">V19 couldn't work out who the next pages would reach. This doesn't mean everything is covered.</p>
  </section>;
  if (!coverage) return null;
  const gaps = coverage.bySeverity.flatMap(s => s.gaps.map(g => ({ ...g, policy: s.policyName, key: `${s.severities.join(",")}:${g.kind}:${g.from}` })));
  return <section aria-labelledby="oncall-ahead" className="space-y-2">
    <h2 id="oncall-ahead" className="text-sm font-medium text-zinc-100">Next 14 days</h2>
    <p className="text-xs text-zinc-300">{coverage.line}</p>
    {gaps.length > 0 && <ul className="space-y-1">
      {gaps.slice(0, 6).map(g => <li key={g.key} className="flex items-start gap-2 text-xs text-zinc-300">
        <span aria-hidden="true" className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${g.kind === "late" ? "bg-zinc-500" : "bg-rose-400"}`} />
        <span>{coverageGapLine(g, timeZone)}{g.policy ? ` · ${g.policy}` : ""}</span>
      </li>)}
      {gaps.length > 6 && <li className="text-xs text-zinc-500">{gaps.length - 6} more in the cockpit.</li>}
    </ul>}
    {!coverage.clear && <p className="text-xs text-zinc-500">A forecast of the schedules as they stand now. V19 changes nothing on its own.{canManage ? " Fix it in the cockpit's On-call schedules." : " An owner or admin fixes it in the cockpit."}</p>}
  </section>;
}
