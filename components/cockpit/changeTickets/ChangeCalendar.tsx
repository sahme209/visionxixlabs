"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { placeSpan, RISK_LABEL, shortTime, ticketError, windowText, type CalendarData } from "@/lib/changeTickets/v19/ticketPresentation";

const DAY = 86_400_000;
const RISK_DOT: Record<string, string> = { low: "bg-emerald-400", medium: "bg-sky-400", high: "bg-red-400" };
const FREEZE_BG = "repeating-linear-gradient(135deg, rgba(255,255,255,0.10) 0 6px, rgba(255,255,255,0.02) 6px 12px)";

function startOfLocalDay(t: number) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }

/**
 * The change calendar: one lane per environment. Open change windows are the lighter band, freezes
 * are hatched, booked changes sit on top (V19 tickets filled, Jira/ServiceNow outlined), deploys that
 * ran are ticks (green done, red failed). Click a free spot to book a change there.
 */
export function ChangeCalendar() {
  const [from, setFrom] = useState(() => startOfLocalDay(Date.now()));
  const [days, setDays] = useState(7);
  const [data, setData] = useState<CalendarData | null>(null);
  const [error, setError] = useState<string>();
  const load = useCallback(async () => {
    const res = await fetch(`/api/control/change-calendar?from=${encodeURIComponent(new Date(from).toISOString())}&days=${days}`, { cache: "no-store" }).catch(() => null);
    const json = res ? await res.json().catch(() => null) as { ok?: boolean; data?: CalendarData; error?: string } | null : null;
    if (json?.ok && json.data) { setData(json.data); setError(undefined); } else setError(ticketError(json?.error, "The calendar couldn't be read. Try again."));
  }, [from, days]);
  useEffect(() => { void load(); }, [load]);
  const ticks = useMemo(() => Array.from({ length: days }, (_, i) => from + i * DAY), [from, days]);
  const range = { from: new Date(from).toISOString(), to: new Date(from + days * DAY).toISOString() };
  const nowPct = data ? placeSpan(data.now, data.now, range.from, range.to) : null;

  return (
    <div className="mt-6 space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setFrom(from - days * DAY)} aria-label="Earlier">←</button>
        <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setFrom(startOfLocalDay(Date.now()))}>Today</button>
        <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setFrom(from + days * DAY)} aria-label="Later">→</button>
        <span className="ml-2 text-sm text-zinc-300">{new Date(from).toLocaleDateString(undefined, { month: "long", day: "numeric" })} to {new Date(from + (days - 1) * DAY).toLocaleDateString(undefined, { month: "long", day: "numeric" })}</span>
        <div role="group" aria-label="Days shown" className="ml-auto flex gap-1 text-xs">
          {[7, 14].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={`rounded-full border px-3 py-1 ${days === d ? "border-white/30 bg-white/10 text-zinc-100" : "border-white/10 text-zinc-400"}`}>{d} days</button>)}
        </div>
      </div>
      {error && <p role="status" className="text-sm text-zinc-300">{error}</p>}
      {data && data.conflicts.length > 0 && (
        <div className="rounded-lg border border-white/10 p-4">
          <p className="flex items-center gap-2 text-sm text-zinc-100"><span aria-hidden className="h-2 w-2 rounded-full bg-red-400" />{data.conflicts.length} conflict{data.conflicts.length === 1 ? "" : "s"} to sort out</p>
          <ul className="mt-2 space-y-1 text-xs text-zinc-400">{data.conflicts.map((c) => <li key={`${c.kind}${c.ticketKey}${c.otherKey ?? ""}`}>{c.text}</li>)}</ul>
        </div>
      )}
      {data && (data.environments.length === 0
        ? <p className="cockpit-empty-line">Add an environment under Governance to see its change windows and freezes here.</p>
        : <div className="overflow-x-auto rounded-lg border border-white/10">
          <div className="min-w-[760px]">
            <div className="grid grid-cols-[160px_1fr] border-b border-white/10 text-xs text-zinc-500">
              <div className="px-3 py-2">Environment</div>
              <div className="relative grid" style={{ gridTemplateColumns: `repeat(${days}, 1fr)` }}>
                {ticks.map((t) => <div key={t} className={`border-l border-white/[0.06] px-2 py-2 ${startOfLocalDay(Date.now()) === t ? "text-zinc-100" : ""}`}>{new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}</div>)}
              </div>
            </div>
            {data.environments.map((e) => (
              <div key={e.id} className="grid grid-cols-[160px_1fr] border-b border-white/[0.06] last:border-b-0">
                <div className="px-3 py-3 text-sm">
                  <p className="text-zinc-100">{e.name}</p>
                  <p className="mt-0.5 text-xs text-zinc-500">{e.ruleUnreadable ? "Window rule unreadable" : e.windows === null ? (e.freezes.length ? "Open outside freezes" : "No change windows") : "Change windows"}</p>
                </div>
                <Lane env={e} range={range} days={days} ticks={ticks} nowPct={nowPct?.left ?? null} />
              </div>
            ))}
          </div>
        </div>)}
      {data && <Legend />}
      <FeedPanel />
    </div>
  );
}

function Lane({ env, range, days, ticks, nowPct }: { env: CalendarData["environments"][number]; range: { from: string; to: string }; days: number; ticks: number[]; nowPct: number | null }) {
  const span = (s: string, e: string | null) => placeSpan(s, e, range.from, range.to);
  function book(event: React.MouseEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    const at = Date.parse(range.from) + ((event.clientX - box.left) / box.width) * (Date.parse(range.to) - Date.parse(range.from));
    const start = new Date(Math.round(at / (30 * 60_000)) * 30 * 60_000);
    if (start.getTime() < Date.now()) return;
    window.location.href = `/control/tickets?new=1&environmentId=${encodeURIComponent(env.id)}&start=${encodeURIComponent(start.toISOString())}`;
  }
  return (
    <div className="relative h-16 cursor-copy" onClick={book} title="Click a free spot to book a change here">
      <div aria-hidden className="pointer-events-none absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${days}, 1fr)` }}>{ticks.map((t) => <div key={t} className="border-l border-white/[0.06]" />)}</div>
      {env.windows !== null && <div aria-hidden className="pointer-events-none absolute inset-0 bg-black/40" />}
      {env.windows?.map((w) => { const p = span(w.start, w.end); return p && <div key={w.start} aria-hidden className="pointer-events-none absolute inset-y-0 bg-white/[0.05]" style={{ left: `${p.left}%`, width: `${p.width}%` }} />; })}
      {env.freezes.map((f) => { const p = span(f.start, f.end); return p && <div key={`${f.start}${f.reason}`} className="pointer-events-none absolute inset-y-0" style={{ left: `${p.left}%`, width: `${p.width}%`, background: FREEZE_BG }} title={`Freeze: ${f.reason}`}><span className="sr-only">Freeze {windowText(f.start, f.end)}: {f.reason}</span></div>; })}
      {env.external.map((x) => { const p = span(x.start, x.end); return p && <div key={`${x.provider}${x.key}`} className="absolute top-1.5 h-5 truncate rounded-md border border-white/30 px-1.5 text-xs leading-5 text-zinc-200" style={{ left: `${p.left}%`, width: `${p.width}%` }} title={`${x.key} (${x.provider === "jira" ? "Jira" : "ServiceNow"}), ${x.state}, ${windowText(x.start, x.end)}`}>{x.key}</div>; })}
      {env.tickets.map((t) => { const p = span(t.start, t.end); return p && <Link key={t.id} href={`/control/tickets?ticket=${encodeURIComponent(t.key)}`} className={`absolute bottom-1.5 flex h-6 items-center gap-1.5 truncate rounded-md px-1.5 text-xs ${t.state === "approved" ? "bg-white/15 text-zinc-100" : t.state === "awaiting_approval" ? "border border-dashed border-white/30 text-zinc-200" : "bg-white/5 text-zinc-500"}`} style={{ left: `${p.left}%`, width: `${p.width}%` }} title={`${t.key} ${t.title}, ${RISK_LABEL[t.risk] ?? t.risk}, ${t.state.replaceAll("_", " ")}, ${windowText(t.start, t.end)}`}>
        <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${RISK_DOT[t.risk] ?? "bg-zinc-500"}`} /><span className="truncate">{t.key} {t.title}</span></Link>; })}
      {env.deploys.map((d) => { const p = span(d.start, d.start); return p && <span key={d.id} className={`pointer-events-none absolute top-0 h-2 w-0.5 ${d.status !== "completed" ? "bg-sky-400" : d.conclusion === "success" ? "bg-emerald-400" : "bg-red-400"}`} style={{ left: `${p.left}%` }} title={`${d.repository} ${shortTime(d.start)}${d.changeTicket ? ` under ${d.changeTicket}` : ""}`} />; })}
      {nowPct !== null && <div aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-white/70" style={{ left: `${nowPct}%` }} />}
    </div>
  );
}

function Legend() {
  return (
    <ul aria-label="Calendar key" className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-zinc-400">
      <li className="flex items-center gap-2"><span aria-hidden className="h-3 w-5 rounded-sm bg-white/[0.08]" />Change window open</li>
      <li className="flex items-center gap-2"><span aria-hidden className="h-3 w-5 rounded-sm bg-black/60 ring-1 ring-white/10" />Outside windows (deploys refused)</li>
      <li className="flex items-center gap-2"><span aria-hidden className="h-3 w-5 rounded-sm" style={{ background: FREEZE_BG }} />Freeze</li>
      <li className="flex items-center gap-2"><span aria-hidden className="h-3 w-5 rounded-sm bg-white/15" />Approved V19 change</li>
      <li className="flex items-center gap-2"><span aria-hidden className="h-3 w-5 rounded-sm border border-dashed border-white/30" />Waiting for approval</li>
      <li className="flex items-center gap-2"><span aria-hidden className="h-3 w-5 rounded-sm border border-white/30" />Jira or ServiceNow window</li>
      <li className="flex items-center gap-2"><span aria-hidden className="h-3 w-0.5 bg-emerald-400" /><span aria-hidden className="h-3 w-0.5 bg-red-400" />Deploys (done, failed)</li>
    </ul>
  );
}

function FeedPanel() {
  const [state, setState] = useState<{ active: boolean; createdAt: string | null; canManage: boolean } | null>(null);
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const load = useCallback(async () => {
    const res = await fetch("/api/control/change-calendar?feed=1", { cache: "no-store" }).catch(() => null);
    const json = res ? await res.json().catch(() => null) as { ok?: boolean; data?: typeof state } | null : null;
    if (json?.ok && json.data) setState(json.data);
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function post(action: "create_feed" | "revoke_feed") {
    setError(undefined);
    const res = await fetch("/api/control/change-calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }).catch(() => null);
    const json = res ? await res.json().catch(() => null) as { ok?: boolean; data?: { url?: string }; error?: string } | null : null;
    if (!json?.ok) { setError(json?.error === "workspace_admin_required" ? "Only owners and admins can change the subscription link." : "That didn't save. Try again."); return; }
    setUrl(action === "create_feed" ? json.data?.url : undefined);
    await load();
  }
  if (!state) return null;
  return (
    <section aria-labelledby="calendar-feed" className="rounded-lg border border-white/10 p-4 text-sm">
      <h2 id="calendar-feed" className="text-sm font-medium text-zinc-100">See it in Google Calendar, Outlook or Apple Calendar</h2>
      <p className="mt-1 text-xs text-zinc-400">A private subscription link shows booked changes and freezes in your team&apos;s own calendar, refreshed by the calendar app (usually every few hours). It carries titles, environments, windows and states only. Anyone with the link can read it, so share it like a password.</p>
      {url && <div className="mt-3"><p className="text-xs text-zinc-400">Copy it now; it won&apos;t be shown again.</p><input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1 font-mono text-xs text-zinc-100" aria-label="Calendar subscription link" /></div>}
      {!url && <p className="mt-3 text-xs text-zinc-400">{state.active ? `A link is on (made ${shortTime(state.createdAt ?? "")}).` : "No link yet."}</p>}
      {state.canManage
        ? <div className="mt-3 flex gap-2">
          <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => void post("create_feed")}>{state.active ? "Make a new link (the old one stops)" : "Make a subscription link"}</button>
          {state.active && <button type="button" className="cockpit-btn cockpit-btn-sm cockpit-btn-danger" onClick={() => void post("revoke_feed")}>Turn off</button>}
        </div>
        : <p className="mt-2 text-xs text-zinc-500">Owners and admins make the link.</p>}
      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
    </section>
  );
}
