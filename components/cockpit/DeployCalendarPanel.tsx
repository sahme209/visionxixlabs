"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CALENDAR_ERRORS, OUTCOME_WORD, agendaHeadline, checkSentences, reconcile, reconciliationSummary, upcomingSlots,
  type CalendarPolicy,
} from "@/lib/deployCalendar/calendarKernel";
import { POLICY_WORDS, deployVia, slotWhen, unplannedLine, type DeployCalendarData } from "@/lib/deployCalendar/calendarPresentation";

type Link = { id: string; person: string; createdAt: string; lastReadAt: string | null };
const ERRORS: Record<string, string> = { ...CALENDAR_ERRORS, cross_origin_refused: "Open the cockpit from its own address and try again." };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const DAY = 86_400_000;

async function post(path: string, body: unknown): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const json = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
  return { ok: Boolean(res?.ok && json?.ok), error: json?.error };
}

/**
 * Governance → Deploy calendar. The rules for the whole workspace (subscriptions on or off, how much a
 * subscribed calendar shows, whether slots may overlap), every working subscription link with a Stop, and
 * the slots booked ahead with a Cancel. People book slots in the desktop app, Deployments → Calendar.
 */
export function DeployCalendarPanel() {
  const [data, setData] = useState<DeployCalendarData | null>(null);
  const [links, setLinks] = useState<Link[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/control/deploy-calendar", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: DeployCalendarData } | null : null;
    if (res?.ok && body?.ok && body.data) {
      setData(body.data); setFailed(false);
      if (body.data.canManage) {
        const l = await fetch("/api/control/deploy-calendar/feeds", { cache: "no-store" }).catch(() => null);
        const lb = l ? await l.json().catch(() => null) as { ok?: boolean; data?: { links: Link[] } } | null : null;
        setLinks(l?.ok && lb?.ok && lb.data ? lb.data.links : null);
      }
    } else setFailed(true);
  }, []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const now = useMemo(() => new Date(data ? Date.parse(data.readAt) : 0), [data]);
  const upcoming = useMemo(() => (data ? upcomingSlots(data.slots, data.environments, data.policy, now) : []), [data, now]);
  const record = useMemo(() => (data?.deploys ? reconcile(data.slots, data.deploys, now) : null), [data, now]);

  async function act(path: string, body: unknown, done: string) {
    setBusy(true);
    const r = await post(path, body);
    setBusy(false);
    setMessage(r.ok ? done : ERRORS[r.error ?? ""] ?? "That didn't go through. Try again.");
    await load();
  }
  const save = (change: Partial<CalendarPolicy>) => data && act("/api/control/deploy-calendar/policy", { ...data.policy, ...change }, "Saved. It's in the audit log.");

  if (failed) return <p className="mt-3 text-sm text-zinc-300">{CALENDAR_ERRORS.deploy_calendar_unavailable} <button type="button" onClick={() => void load()} className="underline">Try again</button></p>;
  if (!data) return <p role="status" className="cockpit-loading mt-3" aria-live="polite">Loading the deploy calendar…</p>;

  const radio = <K extends keyof CalendarPolicy>(key: K, legend: string, values: ReadonlyArray<CalendarPolicy[K]>) => (
    <fieldset className="mt-4" disabled={!data.canManage || busy}>
      <legend className="text-sm font-medium text-zinc-100">{legend}</legend>
      <div className="mt-2 grid gap-2">
        {values.map((v) => (
          <label key={String(v)} className="flex items-start gap-2 text-sm text-zinc-300">
            <input type="radio" name={`dc-${key}`} className="mt-1" checked={data.policy[key] === v} onChange={() => void save({ [key]: v } as Partial<CalendarPolicy>)} />
            {(POLICY_WORDS[key] as Record<string, string>)[String(v)]}
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <div className="mt-4">
      {message && <p role="status" className="mb-3 text-sm text-zinc-300">{message}</p>}
      {!data.canManage && <p className="text-xs text-zinc-400">Owners and admins change these rules. You can book and cancel your own slots in the desktop app, Deployments → Calendar.</p>}
      <fieldset className="mt-4" disabled={!data.canManage || busy}>
        <legend className="text-sm font-medium text-zinc-100">Deploys need a booked slot</legend>
        <p className="mt-1 text-xs text-zinc-400">Ticked, an environment takes a deploy only from someone whose own slot on it is open (from 15 minutes before it starts until it ends), and people deploying in their slot go first in a one-at-a-time line, after rollbacks. Runs V19 doesn&apos;t start itself are held the same way until a slot covers them: a GitHub Actions run held by the V19 App, and an agent&apos;s or outside tool&apos;s deploy (Azure DevOps, GitLab, Harness, Octopus Deploy) on the Agent gateway, go on when an open slot names their repository or belongs to the person who approved them. They wait; they are never failed for it. Rollbacks and the audited emergency bypass are never held. Unticked, a slot is a plan and never refuses a deploy. Turning it off raises a security alert.</p>
        <div className="mt-2 grid gap-2">
          {data.environments.map((e) => (
            <label key={e.id} className="flex items-start gap-2 text-sm text-zinc-300">
              <input type="checkbox" className="mt-1" checked={Boolean(e.slotRequired)} onChange={(ev) => void act("/api/control/deploy-calendar/slot-rule", { environmentId: e.id, required: ev.target.checked }, ev.target.checked ? `${e.name} now takes deploys only in a booked slot. It's in the audit log.` : `${e.name} no longer needs a booked slot. It's in the audit log.`)} />
              {e.name}
            </label>
          ))}
        </div>
      </fieldset>
      {radio("overlap", "Two slots on the same environment at once", ["warn", "refuse"])}
      {radio("feeds", "Subscribing in Google Calendar, Outlook or Apple Calendar", ["on", "off"])}
      {radio("feedDetail", "What a subscribed calendar shows", ["full", "busy"])}

      <h3 className="mt-8 text-sm font-medium text-zinc-100">Booked ahead</h3>
      <p className="mt-1 text-xs text-zinc-400">{agendaHeadline(upcoming)} Each slot is checked again against today&apos;s windows and freezes.</p>
      {upcoming.length > 0 && <ul className="mt-3 divide-y divide-white/8 border-y border-white/8">
        {upcoming.slice(0, 50).map((u) => (
          <li key={u.slot.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="min-w-0 text-sm">
              <p className="text-zinc-100">{u.slot.title} <span className="text-zinc-400">· {u.envName} · {slotWhen(u.slot)} · {u.slot.bookedBy}{u.slot.seriesId ? " · repeats" : ""}</span></p>
              {u.check.verdict !== "clear" && checkSentences(u.check, u.envName, new Date(u.slot.startsAt)).map((s) => <p key={s} className="mt-1 text-xs text-zinc-400">{s}</p>)}
            </div>
            {data.canManage && <div className="flex flex-wrap items-center gap-2">
              {(data.members ?? []).some((m) => m.id !== u.slot.bookedByUserId) && <label className="flex items-center gap-2 text-xs text-zinc-400"><span>Hand to</span>
                <select aria-label={`Hand ${u.slot.title} to`} disabled={busy} value="" className="rounded-md border border-white/12 bg-black px-2 py-1 text-xs text-zinc-100" onChange={(e) => { const m = (data.members ?? []).find((x) => x.id === e.target.value); if (m) void act("/api/control/deploy-calendar/slots/hand-over", { slotId: u.slot.id, toUserId: m.id }, `${u.slot.title} is now ${m.label}'s slot. It's in the audit log.`); }}>
                  <option value="">Choose a person</option>
                  {(data.members ?? []).filter((m) => m.id !== u.slot.bookedByUserId).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              </label>}
              <button type="button" disabled={busy} className="cockpit-btn cockpit-btn-sm" onClick={() => void act("/api/control/deploy-calendar/slots/cancel", { slotId: u.slot.id }, `Cancelled ${u.slot.title}. It stays on the record.`)}>Cancel slot</button>
              {u.slot.seriesId && <button type="button" disabled={busy} className="cockpit-btn cockpit-btn-sm" onClick={() => void act("/api/control/deploy-calendar/slots/cancel", { slotId: u.slot.id, series: true }, `Cancelled ${u.slot.title} and the later slots of its series. They stay on the record.`)}>Cancel this and the later ones</button>}
            </div>}
          </li>
        ))}
      </ul>}

      {record && <>
        <h3 className="mt-8 text-sm font-medium text-zinc-100">Planned and what happened · last 7 days</h3>
        <p className="mt-1 text-xs text-zinc-400">{reconciliationSummary(record, now.getTime() - 7 * DAY, now.getTime() + 1)}</p>
        <ul className="mt-2 grid gap-1 text-xs text-zinc-300">
          {record.slots.filter((x) => x.outcome !== "upcoming" && Date.parse(x.slot.startsAt) >= now.getTime() - 7 * DAY && Date.parse(x.slot.startsAt) <= now.getTime()).reverse().slice(0, 30).map((x) => (
            <li key={x.slot.id}>{OUTCOME_WORD[x.outcome]} · {x.slot.title} · {data.environments.find((e) => e.id === x.slot.environmentId)?.name ?? "A removed environment"} · {slotWhen(x.slot)}{deployVia(x.deploy)}</li>
          ))}
        </ul>
        {(() => {
          const unplanned = record.unplanned.filter((d) => Date.parse(d.startedAt ?? d.at) >= now.getTime() - 7 * DAY).reverse();
          if (unplanned.length === 0) return null;
          return (
            <details className="mt-3 text-xs text-zinc-300" data-testid="dc-unplanned">
              <summary className="cursor-pointer text-zinc-200">{unplanned.length} {unplanned.length === 1 ? "deploy" : "deploys"} went out without a slot</summary>
              <ul className="mt-2 grid gap-1">
                {unplanned.slice(0, 50).map((d) => <li key={d.id}>{unplannedLine(d, data.environments.find((e) => e.id === d.environmentId)?.name ?? "A removed environment")}</li>)}
              </ul>
            </details>
          );
        })()}
      </>}

      {data.canManage && <>
        <h3 className="mt-8 text-sm font-medium text-zinc-100">Subscription links</h3>
        <p className="mt-1 text-xs text-zinc-400">Each person makes their own link in the desktop app. A link stops when its owner stops it, makes a new one, or leaves the workspace, or when you stop it here.</p>
        {links === null ? <p className="mt-2 text-xs text-zinc-400">The links couldn&apos;t be read just now.</p>
          : links.length === 0 ? <p className="cockpit-empty mt-3">No one has a calendar link yet.</p>
          : <ul className="mt-3 divide-y divide-white/8 border-y border-white/8">{links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
              <span className="text-zinc-200">{l.person} <span className="text-xs text-zinc-400">· made {when(l.createdAt)} · {l.lastReadAt ? `last read ${when(l.lastReadAt)}` : "not read yet"}</span></span>
              <button type="button" disabled={busy} className="cockpit-btn cockpit-btn-sm" onClick={() => void act("/api/control/deploy-calendar/feeds/stop", { feedId: l.id }, `Stopped ${l.person}'s link.`)}>Stop link</button>
            </li>
          ))}</ul>}
      </>}
    </div>
  );
}
