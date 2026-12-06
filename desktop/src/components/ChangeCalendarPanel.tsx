/**
 * Deployments → Calendar: one lane per environment showing when deploys are allowed (change windows),
 * refused (freezes), what is booked (V19 change tickets; Jira and ServiceNow windows) and what ran.
 * Conflicts are listed above the lanes; click a free spot to book a change there. Same data as the
 * cockpit's Change calendar (lib/changeTickets/v19). The subscription link lives in the cockpit.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { desktopClient } from "../lib/desktopClient";
import { openCockpitPage } from "../lib/cockpitLinks";
import { BookChangeForm } from "./V19ChangeTickets";
import { placeSpan, RISK_LABEL, shortTime, ticketError, windowText, type CalendarData } from "../../../lib/changeTickets/v19/ticketPresentation";

const DAY = 86_400_000;
const RISK_DOT: Record<string, string> = { low: "bg-emerald-400", medium: "bg-sky-400", high: "bg-red-400" };
const FREEZE_BG = "repeating-linear-gradient(135deg, rgba(255,255,255,0.10) 0 6px, rgba(255,255,255,0.02) 6px 12px)";
const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function ChangeCalendarPanel({ active }: { active: boolean }) {
  const [from, setFrom] = useState(() => dayStart(Date.now()));
  const [data, setData] = useState<CalendarData | null>(null);
  const [error, setError] = useState<string>();
  const [booking, setBooking] = useState<{ environmentId: string; environmentName: string; start: string } | null>(null);
  const [booked, setBooked] = useState<string>();
  const days = 7;
  const load = useCallback(async () => {
    const r = await desktopClient.getChangeCalendar(new Date(from).toISOString(), days);
    if (r.ok) { setData(r.data); setError(undefined); } else setError(ticketError(r.error, "The calendar couldn't be read. Try again."));
  }, [from]);
  useEffect(() => { if (active) void load(); }, [active, load]);
  const ticks = useMemo(() => Array.from({ length: days }, (_, i) => from + i * DAY), [from]);
  const range = { from: new Date(from).toISOString(), to: new Date(from + days * DAY).toISOString() };
  const now = data ? placeSpan(data.now, data.now, range.from, range.to) : null;

  return (
    <section aria-labelledby="change-calendar-title" className="glass-card space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="change-calendar-title" className="mr-auto text-sm font-semibold text-zinc-100">Change calendar</h2>
        <button type="button" className="btn-secondary btn-sm" aria-label="Previous week" onClick={() => setFrom(from - days * DAY)}>←</button>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setFrom(dayStart(Date.now()))}>This week</button>
        <button type="button" className="btn-secondary btn-sm" aria-label="Next week" onClick={() => setFrom(from + days * DAY)}>→</button>
        <button type="button" className="btn-secondary btn-quiet btn-sm" onClick={() => void openCockpitPage("/control/calendar")}>Add to your calendar app</button>
      </div>
      {error && <p role="status" className="text-xs text-zinc-300">{error}</p>}
      {booked && <p role="status" className="text-xs text-zinc-300">Booked {booked}. It waits for an approver in Tickets → Change requests.</p>}
      {data && data.conflicts.length > 0 && <div className="rounded-md border border-white/10 p-3 text-xs text-zinc-400">
        <p className="flex items-center gap-2 text-sm text-zinc-100"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-red-400" />{data.conflicts.length} conflict{data.conflicts.length === 1 ? "" : "s"} to sort out</p>
        <ul className="mt-1 space-y-1">{data.conflicts.map((c) => <li key={`${c.kind}${c.ticketKey}${c.otherKey ?? ""}`}>{c.text}</li>)}</ul>
      </div>}
      {booking && <div className="rounded-md border border-white/10 p-3">
        <p className="mb-2 text-xs text-zinc-400">Book a change on {booking.environmentName} at {shortTime(booking.start)}</p>
        <BookChangeForm environmentId={booking.environmentId} start={booking.start} onDone={(key) => { setBooking(null); if (key) { setBooked(key); void load(); } }} />
      </div>}
      {data && (data.environments.length === 0 ? <p className="text-xs text-zinc-500">No environments yet. Add one in Settings → Environments to see its change windows and freezes here.</p>
        : <div className="overflow-x-auto rounded-md border border-white/10">
          <div className="min-w-[680px]">
            <div className="grid grid-cols-[132px_1fr] border-b border-white/10 text-xs text-zinc-500">
              <div className="px-3 py-2">Environment</div>
              <div className="grid" style={{ gridTemplateColumns: `repeat(${days}, 1fr)` }}>{ticks.map((t) => <div key={t} className={`border-l border-white/[0.06] px-2 py-2 ${dayStart(Date.now()) === t ? "text-zinc-100" : ""}`}>{new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}</div>)}</div>
            </div>
            {data.environments.map((e) => <div key={e.id} className="grid grid-cols-[132px_1fr] border-b border-white/[0.06] last:border-b-0">
              <div className="px-3 py-3"><p className="truncate text-sm text-zinc-100">{e.name}</p><p className="text-xs text-zinc-500">{e.ruleUnreadable ? "Rule unreadable" : e.windows === null ? "No windows" : "Windows"}</p></div>
              <div className="relative h-14 cursor-copy" title="Click a free spot to book a change here" onClick={(ev) => {
                if (ev.target !== ev.currentTarget) return;
                const box = ev.currentTarget.getBoundingClientRect();
                const at = Date.parse(range.from) + ((ev.clientX - box.left) / box.width) * days * DAY;
                const start = Math.round(at / 1_800_000) * 1_800_000;
                if (start > Date.now()) { setBooked(undefined); setBooking({ environmentId: e.id, environmentName: e.name, start: new Date(start).toISOString() }); }
              }}>
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${days}, 1fr)` }}>{ticks.map((t) => <div key={t} className="border-l border-white/[0.06]" />)}</div>
                {e.windows !== null && <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/40" />}
                {e.windows?.map((w) => { const p = placeSpan(w.start, w.end, range.from, range.to); return p && <div key={w.start} aria-hidden="true" className="pointer-events-none absolute inset-y-0 bg-white/[0.05]" style={{ left: `${p.left}%`, width: `${p.width}%` }} />; })}
                {e.freezes.map((f) => { const p = placeSpan(f.start, f.end, range.from, range.to); return p && <div key={`${f.start}${f.reason}`} className="pointer-events-none absolute inset-y-0" style={{ left: `${p.left}%`, width: `${p.width}%`, background: FREEZE_BG }} title={`Freeze: ${f.reason}`}><span className="sr-only">Freeze {windowText(f.start, f.end)}: {f.reason}</span></div>; })}
                {e.external.map((x) => { const p = placeSpan(x.start, x.end, range.from, range.to); return p && <div key={`${x.provider}${x.key}`} className="pointer-events-none absolute top-1 h-5 truncate rounded-md border border-white/30 px-1.5 text-xs leading-5 text-zinc-200" style={{ left: `${p.left}%`, width: `${p.width}%` }} title={`${x.key}, ${x.state}`}>{x.key}</div>; })}
                {e.tickets.map((t) => { const p = placeSpan(t.start, t.end, range.from, range.to); return p && <div key={t.id} className={`pointer-events-none absolute bottom-1 flex h-5 items-center gap-1.5 truncate rounded-md px-1.5 text-xs ${t.state === "approved" ? "bg-white/15 text-zinc-100" : t.state === "awaiting_approval" ? "border border-dashed border-white/30 text-zinc-200" : "bg-white/5 text-zinc-500"}`} style={{ left: `${p.left}%`, width: `${p.width}%` }} title={`${t.key} ${t.title}, ${RISK_LABEL[t.risk] ?? t.risk}, ${windowText(t.start, t.end)}`}>
                  <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${RISK_DOT[t.risk] ?? "bg-zinc-500"}`} /><span className="truncate">{t.key} {t.title}</span></div>; })}
                {e.deploys.map((d) => { const p = placeSpan(d.start, d.start, range.from, range.to); return p && <span key={d.id} aria-hidden="true" className={`pointer-events-none absolute top-0 h-2 w-0.5 ${d.status !== "completed" ? "bg-sky-400" : d.conclusion === "success" ? "bg-emerald-400" : "bg-red-400"}`} style={{ left: `${p.left}%` }} />; })}
                {now && <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-white/70" style={{ left: `${now.left}%` }} />}
              </div>
            </div>)}
          </div>
        </div>)}
      <p className="text-xs text-zinc-500">Light band: change window open. Hatched: freeze. Filled: approved V19 change; dashed: waiting for approval; outlined: Jira or ServiceNow window. Ticks: deploys (green done, red failed).</p>
    </section>
  );
}
