/**
 * Deployments → Calendar. The team's deploy calendar: book a slot on an environment, see every slot on
 * the Open water picture next to the change windows and freezes, and see afterwards what really went
 * out. Each slot is checked against the release gate's own rule (and the other slots) as you type, again
 * by the server when you book, and again every time the calendar is read, so a freeze added later shows
 * on the slot at once. Subscribe in your own calendar with a personal link. Owners and admins set the
 * rules in the cockpit, Governance → Deploy calendar.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import "./DeployLaneBoard.css";
import "./DeployCalendar.css";
import {
  agendaHeadline, CALENDAR_ERRORS, checkSentences, checkSlot, OUTCOME_TONE, OUTCOME_WORD, reconcile, reconciliationSummary, upcomingSlots, calendarTime, spanWords,
  type CalendarEnvironment, type UpcomingSlot,
} from "../../../lib/deployCalendar/calendarKernel";
import { POLICY_WORDS, slotsAsBooked, slotWhen, type DeployCalendarData } from "../../../lib/deployCalendar/calendarPresentation";
import { desktopClient } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";
import { openExternal } from "../lib/notifications";
import { OpenWaterPanel } from "./OpenWater";
import { Notice } from "./Notice";
import type { ReactNode } from "react";

type State = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; data: DeployCalendarData };
const LENGTHS = [15, 30, 60, 120, 240] as const;
const DAY = 86_400_000;

const pad = (n: number) => String(n).padStart(2, "0");
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The next quarter hour, at least 15 minutes away. */
function nextQuarter(now: Date): Date { const d = new Date(now.getTime() + 15 * 60_000); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0); return d; }

function Dot({ tone, label }: { tone: string; label: string }) {
  return <span className="dl-dot" data-tone={tone}><span aria-hidden="true" />{label}</span>;
}

/** The first sentence that needs a look, for the slot's bar on the picture; none when the slot fits. */
const warningOf = (u: UpcomingSlot) => (u.check.verdict === "clear" ? undefined : checkSentences(u.check, u.envName, new Date(u.slot.startsAt)).find((s) => !s.startsWith("Inside")));

export function DeployCalendar({ footer, changeRequests = [] }: { footer?: ReactNode; changeRequests?: ReadonlyArray<{ environment: string; at: string; label: string }> }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [notice, setNotice] = useState<string | null>(null);
  const [booking, setBooking] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const apply = useCallback((r: Awaited<ReturnType<typeof desktopClient.deployCalendar>>) => {
    setState((prev) => (r.ok ? { kind: "ready", data: r.data } : prev.kind === "ready" ? prev : { kind: "error", error: r.error }));
  }, []);
  const load = useCallback(async () => apply(await desktopClient.deployCalendar()), [apply]);
  useEffect(() => {
    let live = true;
    const read = () => desktopClient.deployCalendar().then((r) => { if (live) apply(r); });
    void read();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void read(); }, 60_000);
    return () => { live = false; clearInterval(timer); };
  }, [apply]);

  const data = state.kind === "ready" ? state.data : null;
  // "Now" is when the server read the calendar, so the page never disagrees with what it was given.
  const now = useMemo(() => new Date(data ? Date.parse(data.readAt) : 0), [data]);
  const upcoming = useMemo(() => (data ? upcomingSlots(data.slots, data.environments, data.policy, now) : []), [data, now]);
  const record = useMemo(() => (data && data.deploys ? reconcile(data.slots, data.deploys, now) : null), [data, now]);
  const bars = useMemo(() => slotsAsBooked(upcoming, warningOf), [upcoming]);
  const past = record ? record.slots.filter((x) => Date.parse(x.slot.startsAt) <= now.getTime() && Date.parse(x.slot.startsAt) >= now.getTime() - 7 * DAY && x.outcome !== "upcoming").reverse() : [];
  const unplanned = record ? record.unplanned.filter((d) => Date.parse(d.startedAt ?? d.at) >= now.getTime() - 7 * DAY) : [];

  const cancel = async (slotId: string, title: string) => {
    setNotice(null);
    const r = await desktopClient.cancelDeploySlot(slotId);
    setNotice(r.ok ? `Cancelled ${title}. It stays on the record as cancelled.` : CALENDAR_ERRORS[r.error] ?? humanError(r.error, "That didn't go through. Try again."));
    await load(); setRefreshKey((k) => k + 1);
  };

  return (
    <section className="deploy-lanes deploy-calendar" aria-labelledby="deploy-calendar-title">
      <div className="dl-head">
        <div>
          <h2 id="deploy-calendar-title">Deploy calendar</h2>
          {data && <p className="dl-sub">{agendaHeadline(upcoming)}</p>}
        </div>
        {data && data.environments.length > 0 && <button type="button" className="btn-primary" aria-expanded={booking} onClick={() => setBooking((b) => !b)}>{booking ? "Close" : "Book a slot"}</button>}
      </div>
      <p className="dl-intro">Book when you plan to deploy, so the team sees who deploys where and when. Each slot is checked against the release gate&apos;s own change window and freezes, and against the other slots on that environment, and checked again every time this page reads. A slot is a plan: the release gate still decides when the deploy goes out.</p>
      {notice && <p role="status" className="dl-notice">{notice}</p>}
      {state.kind === "loading" && <p className="dl-empty">Reading the calendar…</p>}
      {state.kind === "error" && <Notice onRetry={() => void load()}>{CALENDAR_ERRORS[state.error] ?? humanError(state.error, CALENDAR_ERRORS.deploy_calendar_unavailable)}</Notice>}
      {data && data.environments.length === 0 && <p className="dl-empty">No environments yet. Add them under Settings → Environments; each one gets its own row on the calendar.</p>}
      {data && booking && data.environments.length > 0 && <BookSlot data={data} onBooked={async (message) => { setNotice(message); setBooking(false); await load(); setRefreshKey((k) => k + 1); }} />}

      {data && data.environments.length > 0 && <OpenWaterPanel booked={changeRequests} slots={bars} daysBack={1} days={14} refreshKey={refreshKey} />}

      {data && upcoming.length > 0 && (
        <div>
          <h3>Booked ahead</h3>
          <ul className="dl-rows">
            {upcoming.map((u) => {
              const sentences = checkSentences(u.check, u.envName, new Date(u.slot.startsAt));
              const mine = Boolean(u.slot.bookedByUserId) && u.slot.bookedByUserId === data.meId;
              const live = Date.parse(u.slot.startsAt) <= now.getTime();
              return (
                <li key={u.slot.id} className="dl-row dc-slot">
                  <div className="dl-row-head">
                    <div className="dl-row-main">
                      <p className="dl-env">{u.slot.title}<span className="dl-tier">{u.envName}</span>{live && <Dot tone="running" label="Slot open now" />}{u.check.verdict === "refuse" && <Dot tone="failed" label="Gate would refuse" />}{u.check.verdict === "warn" && <Dot tone="attention" label="Needs a look" />}</p>
                      <p className="dl-sentence">{slotWhen(u.slot)} · {u.slot.bookedBy}{u.slot.repositoryFullName ? ` · ${u.slot.repositoryFullName}${u.slot.ref ? ` (${u.slot.ref})` : ""}` : ""}</p>
                      {u.check.verdict !== "clear" && sentences.map((s) => <p key={s} className="dl-muted">{s}</p>)}
                      {u.slot.note && <p className="dl-muted">{u.slot.note}</p>}
                    </div>
                    {(mine || data.canManage) && <button type="button" className="btn-secondary" onClick={() => void cancel(u.slot.id, u.slot.title)}>{mine ? "Cancel my slot" : "Cancel slot"}</button>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {data && record && (past.length > 0 || unplanned.length > 0) && (
        <div>
          <h3>Planned and what happened · last 7 days</h3>
          <p className="dl-sub">{reconciliationSummary(record, now.getTime() - 7 * DAY, now.getTime() + 1)}</p>
          <ul className="dc-record">
            {past.map((x) => {
              const env = data.environments.find((e) => e.id === x.slot.environmentId)?.name ?? "A removed environment";
              const detail = x.outcome === "late" && x.lateByMs ? `, ${spanWords(x.lateByMs)} after the slot` : x.deploy ? `, ${calendarTime(x.deploy.startedAt ?? x.deploy.at)}` : "";
              return <li key={x.slot.id}><Dot tone={OUTCOME_TONE[x.outcome]} label={`${OUTCOME_WORD[x.outcome]}${detail}`} /><span>{x.slot.title} · {env} · {slotWhen(x.slot)} · {x.slot.bookedBy}</span></li>;
            })}
          </ul>
          {unplanned.length > 0 && (
            <details className="dc-unplanned">
              <summary>{unplanned.length} {unplanned.length === 1 ? "deploy" : "deploys"} went out without a slot</summary>
              <ul className="dc-record">{unplanned.slice(0, 50).map((d) => <li key={d.id}><span>{d.repositoryFullName ?? "A deploy"} · {data.environments.find((e) => e.id === d.environmentId)?.name ?? "A removed environment"} · {calendarTime(d.startedAt ?? d.at)}{d.by ? ` · ${d.by}` : ""}</span></li>)}</ul>
            </details>
          )}
        </div>
      )}
      {data && data.deploys === null && <p className="dl-muted">Last week&apos;s deploys couldn&apos;t be read, so planned against what happened isn&apos;t shown.</p>}

      {data && <Subscribe data={data} onChange={load} />}
      {footer}
    </section>
  );
}

function BookSlot({ data, onBooked }: { data: DeployCalendarData; onBooked: (message: string) => Promise<void> }) {
  const readAt = new Date(data.readAt);
  const start0 = nextQuarter(readAt);
  const [environmentId, setEnvironmentId] = useState(data.environments[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [repo, setRepo] = useState("");
  const [date, setDate] = useState(localDate(start0));
  const [time, setTime] = useState(`${pad(start0.getHours())}:${pad(start0.getMinutes())}`);
  const [minutes, setMinutes] = useState<number>(60);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const env: CalendarEnvironment | undefined = data.environments.find((e) => e.id === environmentId);
  const startsAt = new Date(`${date}T${time}`);
  const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
  const valid = Number.isFinite(startsAt.getTime());
  const check = env && valid ? checkSlot({ environment: env, startsAt, endsAt, slots: data.slots, policy: data.policy }) : null;
  const sentences = check && env ? checkSentences(check, env.name, startsAt) : [];
  const inPast = valid && startsAt.getTime() < Date.parse(data.readAt) - 60_000;
  // One click to the first time the gate would let it through: the next opening, or the end of the freeze.
  const moveTo = check?.fit.kind === "closed_at_start" ? check.fit.nextOpen : check?.fit.kind === "frozen_at_start" ? check.fit.endsAt : null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!env || !check || check.verdict === "refuse" || inPast) return;
    setBusy(true); setError(null);
    const r = await desktopClient.bookDeploySlot({ environmentId, title, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), ...(repo.trim() ? { repositoryFullName: repo.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
    setBusy(false);
    if (!r.ok) { setError(CALENDAR_ERRORS[r.error] ?? humanError(r.error, "The slot wasn't booked. Try again.")); return; }
    await onBooked(`Booked ${r.data.slot.title} on ${env.name}, ${slotWhen(r.data.slot)}.${r.data.verdict === "warn" ? " It needs a look: see the note under it." : ""}`);
  };
  return (
    <form className="dl-settings dc-form" onSubmit={(e) => void submit(e)} aria-label="Book a deploy slot">
      <div className="dc-grid">
        <label>Environment<select value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)}>{data.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <label>What you&apos;re deploying<input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="card-portal v3.2" /></label>
        <label><span>Repository <span className="dl-muted">(optional)</span></span><input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/name" /></label>
        <label>Day<input type="date" required value={date} min={localDate(readAt)} onChange={(e) => setDate(e.target.value)} /></label>
        <label>Starts<input type="time" required step={300} value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <label>Length<select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{LENGTHS.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select></label>
      </div>
      <label><span>Note for the team <span className="dl-muted">(optional)</span></span><input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Database migration first; rollback plan in the change request" /></label>
      <div aria-live="polite" className="dc-check" data-verdict={inPast ? "refuse" : check?.verdict ?? "clear"}>
        {inPast ? <p>That time has already passed.</p> : sentences.map((s) => <p key={s}>{s}</p>)}
        {!inPast && moveTo && <button type="button" className="btn-secondary dc-move" onClick={() => { const d = new Date(Math.ceil(Date.parse(moveTo) / 60_000) * 60_000); setDate(localDate(d)); setTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`); }}>Move to {calendarTime(moveTo)}</button>}
      </div>
      {error && <p role="alert" className="dl-notice">{error}</p>}
      <button type="submit" className="btn-primary" disabled={busy || !title.trim() || !check || check.verdict === "refuse" || inPast}>{busy ? "Booking…" : "Book slot"}</button>
    </form>
  );
}

function Subscribe({ data, onChange }: { data: DeployCalendarData; onChange: () => Promise<void> }) {
  const [link, setLink] = useState<{ url: string; webcalUrl: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const make = async () => {
    setMessage(null);
    const r = await desktopClient.createDeployCalendarFeed();
    if (!r.ok) { setMessage(CALENDAR_ERRORS[r.error] ?? humanError(r.error, "The link wasn't made. Try again.")); return; }
    setLink(r.data); await onChange();
  };
  const stop = async () => {
    setMessage(null);
    const r = await desktopClient.stopDeployCalendarFeed();
    setMessage(r.ok ? "Your link is stopped. Calendars subscribed with it stop updating." : CALENDAR_ERRORS[r.error] ?? humanError(r.error, "That didn't go through. Try again."));
    setLink(null); await onChange();
  };
  const copy = async () => { try { await navigator.clipboard.writeText(link?.url ?? ""); setMessage("Copied. In Google Calendar, use Other calendars → From URL; in Outlook, Add calendar → Subscribe from web."); } catch { setMessage("Copy didn't work here. Select the link and copy it."); } };
  return (
    <div className="dl-settings dc-subscribe">
      <strong>In your own calendar</strong>
      {data.policy.feeds === "off" ? <p className="dl-muted">{CALENDAR_ERRORS.calendar_feeds_off}</p> : <>
        <p className="dl-muted">A private link that shows every booked slot and freeze in Google Calendar, Outlook or Apple Calendar, updated about every 15 minutes. It is yours alone: it stops when you stop it, make a new one, or leave the workspace. {data.policy.feedDetail === "busy" ? "This workspace shows only which environment is booked, not titles or names." : ""}</p>
        {link ? <>
          <p className="dc-link"><code>{link.url}</code></p>
          <p className="dl-muted">This link is shown only now. Anyone who has it can see the calendar, so keep it to yourself.</p>
          <div className="dc-actions"><button type="button" className="btn-primary" onClick={() => void openExternal(link.webcalUrl)}>Open in my calendar app</button><button type="button" className="btn-secondary" onClick={() => void copy()}>Copy link</button></div>
        </> : data.myFeed ? <>
          <p className="dl-sentence">You have a link, made {calendarTime(data.myFeed.createdAt)}{data.myFeed.lastReadAt ? `, last read by your calendar ${calendarTime(data.myFeed.lastReadAt)}` : ", not read by a calendar yet"}.</p>
          <div className="dc-actions"><button type="button" className="btn-secondary" onClick={() => void make()}>Make a new link</button><button type="button" className="btn-secondary" onClick={() => void stop()}>Stop my link</button></div>
        </> : <div className="dc-actions"><button type="button" className="btn-secondary" onClick={() => void make()}>Make my calendar link</button></div>}
      </>}
      {message && <p role="status" className="dl-notice">{message}</p>}
      <p className="dl-muted">{POLICY_WORDS.overlap[data.policy.overlap]}.{data.canManage ? " Change the calendar rules in the cockpit, Governance → Deploy calendar." : ""}</p>
    </div>
  );
}
