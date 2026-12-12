/**
 * Deployments → Calendar. The team's deploy calendar: book a slot on an environment, see every slot on
 * the Open water picture next to the change windows and freezes, and see afterwards what really went
 * out. Each slot is checked against the release gate's own rule (and the other slots) as you type, again
 * by the server when you book, and again every time the calendar is read, so a freeze added later shows
 * on the slot at once. Subscribe in your own calendar with a personal link. Owners and admins set the
 * rules in the cockpit, Governance → Deploy calendar.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import "./DeployLaneBoard.css";
import "./DeployCalendar.css";
import {
  agendaHeadline, CALENDAR_ERRORS, checkSentences, checkSlot, dayAndTime, OUTCOME_TONE, OUTCOME_WORD, reconcile, reconciliationSummary, suggestOpenings, upcomingSlots, calendarTime, spanWords,
  type CalendarEnvironment, type CalendarSlot, type UpcomingSlot,
} from "../../../lib/deployCalendar/calendarKernel";
import { calendarNow, type NowItem } from "../../../lib/deployCalendar/calendarNow";
import { POLICY_WORDS, deployVia, slotsAsBooked, slotWhen, unplannedLine, type DeployCalendarData } from "../../../lib/deployCalendar/calendarPresentation";
import { desktopClient } from "../lib/desktopClient";
import { CALENDAR_BOOK_EVENT, takePendingCalendarBooking } from "../lib/deploymentEvents";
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

export function DeployCalendar({ footer, changeRequests = [], onDeploy }: {
  footer?: ReactNode; changeRequests?: ReadonlyArray<{ environment: string; at: string; label: string }>;
  /** Opens Deploy with this environment selected ("Deploy now" on your open slot). */
  onDeploy?: (environmentId: string) => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [notice, setNotice] = useState<string | null>(null);
  // Open booking form; `replacing` is a slot of yours being moved to a new time, `preset` an open window picked on the picture,
  // `environmentId` the environment Deploy sent here ("Book a slot" on an environment that needs one).
  const [booking, setBookingState] = useState<{ replacing?: CalendarSlot; preset?: { environmentId: string; startsAt: Date; key: number }; environmentId?: string } | null>(null);
  // Deploy may have asked before this mounted (Deployments switches tabs first): take it once, then listen.
  const [askedFor, setAskedFor] = useState<string | null>(() => takePendingCalendarBooking());
  useEffect(() => {
    const ask = () => setAskedFor(takePendingCalendarBooking());
    window.addEventListener(CALENDAR_BOOK_EVENT, ask);
    return () => window.removeEventListener(CALENDAR_BOOK_EVENT, ask);
  }, []);
  const setBooking = (open: boolean | ((b: boolean) => boolean)) => setBookingState((cur) => ((typeof open === "function" ? open(cur !== null) : open) ? cur ?? {} : null));
  // A clock that ticks every 30 seconds, so "in 12 min" and what counts as now never go stale between reads.
  const [tick, setTick] = useState(0);
  useEffect(() => { const timer = setInterval(() => setTick(Date.now()), 30_000); return () => clearInterval(timer); }, []);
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
  // Open the form on the asked-for environment as soon as the calendar has read it.
  if (askedFor && data) {
    setAskedFor(null);
    if (data.environments.some((e) => e.id === askedFor)) setBookingState({ environmentId: askedFor });
  }
  // "Now" starts at when the server read the calendar and moves on with the clock between reads.
  const now = useMemo(() => new Date(Math.max(data ? Date.parse(data.readAt) : 0, tick)), [data, tick]);
  const rightNow = useMemo(() => (data ? calendarNow({ slots: data.slots, deploys: data.deploys, environments: data.environments, policy: data.policy, meId: data.meId, now }) : []), [data, now]);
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
        {data && data.environments.length > 0 && <button type="button" className="btn-primary" aria-expanded={booking !== null} onClick={() => setBooking((b) => !b)}>{booking ? "Close" : "Book a slot"}</button>}
      </div>
      {data && data.environments.length > 0 && <RightNow items={rightNow} onDeploy={onDeploy} onMove={(slotId) => { const s = data.slots.find((x) => x.id === slotId); if (s) setBookingState({ replacing: s }); }} />}
      <p className="dl-intro">Book when you plan to deploy, so the team sees who deploys where and when. Each slot is checked against the release gate&apos;s own change window and freezes, and against the other slots on that environment, and checked again every time this page reads. A slot is a plan: the release gate still decides when the deploy goes out.</p>
      {notice && <p role="status" className="dl-notice">{notice}</p>}
      {state.kind === "loading" && <p className="dl-empty">Reading the calendar…</p>}
      {state.kind === "error" && <Notice onRetry={() => void load()}>{CALENDAR_ERRORS[state.error] ?? humanError(state.error, CALENDAR_ERRORS.deploy_calendar_unavailable)}</Notice>}
      {data && data.environments.length === 0 && <p className="dl-empty">No environments yet. Add them under Settings → Environments; each one gets its own row on the calendar.</p>}
      {data && booking && data.environments.length > 0 && <BookSlot key={booking.replacing?.id ?? booking.preset?.key ?? booking.environmentId ?? "new"} data={data} now={now} replacing={booking.replacing} preset={booking.preset} environmentId={booking.environmentId} onBooked={async (message) => { setNotice(message); setBooking(false); await load(); setRefreshKey((k) => k + 1); }} />}

      {data && data.environments.length > 0 && <OpenWaterPanel booked={changeRequests} slots={bars} daysBack={1} days={14} refreshKey={refreshKey} onBook={(environmentId, startsAt) => { setBookingState({ preset: { environmentId, startsAt, key: Date.now() } }); setNotice(null); }} />}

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
                    {(mine || data.canManage) && <div className="dc-actions">
                      {mine && u.check.verdict !== "clear" && <button type="button" className="btn-secondary" onClick={() => setBookingState({ replacing: u.slot })}>Find a new time</button>}
                      <button type="button" className="btn-secondary" onClick={() => void cancel(u.slot.id, u.slot.title)}>{mine ? "Cancel my slot" : "Cancel slot"}</button>
                    </div>}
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
              const via = deployVia(x.deploy);
              return <li key={x.slot.id}><Dot tone={OUTCOME_TONE[x.outcome]} label={`${OUTCOME_WORD[x.outcome]}${detail}${via}`} /><span>{x.slot.title} · {env} · {slotWhen(x.slot)} · {x.slot.bookedBy}</span></li>;
            })}
          </ul>
          {unplanned.length > 0 && (
            <details className="dc-unplanned">
              <summary>{unplanned.length} {unplanned.length === 1 ? "deploy" : "deploys"} went out without a slot</summary>
              <ul className="dc-record">{unplanned.slice(0, 50).map((d) => <li key={d.id}><span>{unplannedLine(d, data.environments.find((e) => e.id === d.environmentId)?.name ?? "A removed environment")}</span></li>)}</ul>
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

function RightNow({ items, onDeploy, onMove }: { items: NowItem[]; onDeploy?: (environmentId: string) => void; onMove: (slotId: string) => void }) {
  return (
    <div aria-labelledby="dc-now-title">
      <h3 id="dc-now-title" className="sr-only">Right now</h3>
      {items.length === 0 ? <p className="dc-now-empty">Nothing on the calendar in the next two hours, and no freeze in the next day.</p> : (
        <ul className="dc-now" aria-live="polite">
          {items.map((item) => (
            <li key={item.key} data-tone={item.tone}>
              <p>{item.mine && <span className="dc-you">You</span>}{item.text}</p>
              {item.action === "deploy" && onDeploy && <button type="button" className="btn-primary" onClick={() => onDeploy(item.environmentId)}>Deploy now</button>}
              {item.action === "move" && item.slotId && <button type="button" className="btn-secondary" onClick={() => onMove(item.slotId!)}>Find a new time</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BookSlot({ data, now, replacing, preset, environmentId: askedEnvironmentId, onBooked }: { data: DeployCalendarData; now: Date; replacing?: CalendarSlot; preset?: { environmentId: string; startsAt: Date }; environmentId?: string; onBooked: (message: string) => Promise<void> }) {
  const readAt = new Date(data.readAt);
  const start0 = nextQuarter(readAt);
  const form = useRef<HTMLFormElement>(null);
  // Opened from an open window on the picture: bring the form into view with the cursor on what is still to say.
  useEffect(() => {
    if (!preset) return;
    form.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    form.current?.querySelector<HTMLInputElement>("input[required]")?.focus({ preventScroll: true });
  }, [preset]);
  const replacingMinutes = replacing ? Math.round((Date.parse(replacing.endsAt) - Date.parse(replacing.startsAt)) / 60_000) : null;
  const [environmentId, setEnvironmentId] = useState(replacing?.environmentId ?? (preset && data.environments.some((e) => e.id === preset.environmentId) ? preset.environmentId : undefined) ?? askedEnvironmentId ?? data.environments[0]?.id ?? "");
  // Start on the first clear time, so the form opens ready to book; fall back to the next quarter hour.
  const [first] = useState(() => {
    if (preset) return preset.startsAt;
    const e = data.environments.find((x) => x.id === environmentId);
    const o = e ? suggestOpenings({ environment: e, minutes: replacingMinutes ?? 60, from: now, slots: data.slots.filter((x) => x.id !== replacing?.id), policy: data.policy, limit: 1 })[0] : undefined;
    return o ? new Date(o.startsAt) : start0;
  });
  const [title, setTitle] = useState(replacing?.title ?? "");
  const [repo, setRepo] = useState(replacing?.repositoryFullName ?? "");
  const [date, setDate] = useState(localDate(first));
  const [time, setTime] = useState(`${pad(first.getHours())}:${pad(first.getMinutes())}`);
  const [minutes, setMinutes] = useState<number>(replacingMinutes ?? 60);
  const [note, setNote] = useState(replacing?.note ?? "");
  const lengths = replacingMinutes && !(LENGTHS as readonly number[]).includes(replacingMinutes) ? [...LENGTHS, replacingMinutes].sort((a, b) => a - b) : [...LENGTHS];
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const env: CalendarEnvironment | undefined = data.environments.find((e) => e.id === environmentId);
  const startsAt = new Date(`${date}T${time}`);
  const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
  const valid = Number.isFinite(startsAt.getTime());
  const check = env && valid ? checkSlot({ environment: env, startsAt, endsAt, slots: data.slots, policy: data.policy, exceptId: replacing?.id }) : null;
  // The next clear times for this environment and length, found with the same check: pick one instead of guessing.
  const nowMinute = Math.floor(now.getTime() / 60_000);
  const replacingId = replacing?.id;
  const { slots: allSlots, policy } = data;
  const openings = env ? suggestOpenings({ environment: env, minutes, from: new Date(nowMinute * 60_000), slots: allSlots.filter((s) => s.id !== replacingId), policy }) : [];
  const pick = (iso: string) => { const d = new Date(iso); setDate(localDate(d)); setTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`); };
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
    if (replacing) {
      // Moving: the new slot is booked first, so the old one is only let go once the new time is held.
      const c = await desktopClient.cancelDeploySlot(replacing.id);
      await onBooked(c.ok ? `Moved ${r.data.slot.title} to ${env.name}, ${slotWhen(r.data.slot)}. The old time stays on the record as cancelled.` : `Booked the new time, ${slotWhen(r.data.slot)}, but the old slot couldn't be cancelled: ${CALENDAR_ERRORS[c.error] ?? "cancel it under Booked ahead"}.`);
      return;
    }
    await onBooked(`Booked ${r.data.slot.title} on ${env.name}, ${slotWhen(r.data.slot)}.${r.data.verdict === "warn" ? " It needs a look: see the note under it." : ""}`);
  };
  return (
    <form ref={form} className="dl-settings dc-form" onSubmit={(e) => void submit(e)} aria-label={replacing ? `Find a new time for ${replacing.title}` : "Book a deploy slot"}>
      {replacing && <p className="dl-sentence">Finding a new time for {replacing.title}, now {slotWhen(replacing)}. The old slot is cancelled once the new one is booked.</p>}
      <div className="dc-grid">
        <label>Environment<select value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)}>{data.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <label>What you&apos;re deploying<input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="card-portal v3.2" /></label>
        <label><span>Repository <span className="dl-muted">(optional)</span></span><input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/name" /></label>
        <label>Day<input type="date" required value={date} min={localDate(readAt)} onChange={(e) => setDate(e.target.value)} /></label>
        <label>Starts<input type="time" required step={300} value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <label>Length<select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{lengths.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select></label>
      </div>
      {env && (
        <div className="dc-openings">
          <span id="dc-openings-label">{openings.length > 0 ? `Clear times on ${env.name} for ${minutes < 60 ? `${minutes} min` : spanWords(minutes * 60_000)}` : `No clear time on ${env.name} for this length in the next 14 days. Choose a shorter slot, or a time below and read what the gate says.`}</span>
          {openings.length > 0 && <div className="dc-chips" role="group" aria-labelledby="dc-openings-label">
            {openings.map((o) => { const chosen = Math.abs(Date.parse(o.startsAt) - startsAt.getTime()) < 60_000; return <button key={o.startsAt} type="button" className="dc-chip" aria-pressed={chosen} onClick={() => pick(o.startsAt)}>{dayAndTime(o.startsAt, now)}</button>; })}
          </div>}
        </div>
      )}
      {env?.slotRequired && <p className="dl-sentence" data-testid="dc-slot-required">{env.name} takes deploys only inside your own booked slot: from 15 minutes before it starts until it ends. Name the repository and a GitHub or outside pipeline run of it goes on in that slot too.</p>}
      <label><span>Note for the team <span className="dl-muted">(optional)</span></span><input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Database migration first; rollback plan in the change request" /></label>
      <div aria-live="polite" className="dc-check" data-verdict={inPast ? "refuse" : check?.verdict ?? "clear"}>
        {inPast ? <p>That time has already passed.</p> : sentences.map((s) => <p key={s}>{s}</p>)}
        {!inPast && moveTo && <button type="button" className="btn-secondary dc-move" onClick={() => { const d = new Date(Math.ceil(Date.parse(moveTo) / 60_000) * 60_000); setDate(localDate(d)); setTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`); }}>Move to {calendarTime(moveTo)}</button>}
      </div>
      {error && <p role="alert" className="dl-notice">{error}</p>}
      <button type="submit" className="btn-primary" disabled={busy || !title.trim() || !check || check.verdict === "refuse" || inPast}>{busy ? "Booking…" : replacing ? "Move to this time" : "Book slot"}</button>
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
