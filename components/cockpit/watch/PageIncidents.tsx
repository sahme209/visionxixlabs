"use client";
/**
 * Status page incidents in the cockpit: post one, add updates until it's resolved, see how many people follow the page.
 * Everything typed here is public on the page and emailed to its confirmed subscribers.
 */
import { useState } from "react";
import { IMPACT_LABEL, INCIDENT_STATES, STATE_LABEL, type IncidentImpact, type IncidentState, type IncidentUpdate } from "@/lib/watch/watchPageIncidents";

export type PageIncident = { id: string; pageId: string; title: string; impact: IncidentImpact; state: string; serviceIds: string[]; startedAt: string; resolvedAt: string | null; updates: IncidentUpdate[] };
export type PageIncidentsData = { incidents: PageIncident[]; subscribers: Record<string, number> } | null;

const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";
const ERRORS: Record<string, string> = {
  title_invalid: "Give the incident a one-line title.", message_invalid: "Write what's happening (up to 2,000 characters).", services_invalid: "Pick at least one service on this page.",
  too_many: "This page already has 10 open incidents. Resolve one first.", already_resolved: "This incident is already resolved.", changed_meanwhile: "Someone updated it at the same time. Refresh and try again.",
  incidents_not_installed: "Incidents aren't installed yet on this server.", incident_not_saved: "The incident didn't save. Try again.", too_many_updates: "This incident has the most updates it can hold. Post a new one.",
};

async function send(json: Record<string, unknown>): Promise<{ error: string | null; emailed: number }> {
  const res = await fetch("/api/control/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) }).catch(() => null);
  const body = res ? ((await res.json().catch(() => null)) as { ok?: boolean; error?: string; emailed?: number } | null) : null;
  return res?.ok && body?.ok ? { error: null, emailed: body.emailed ?? 0 } : { error: ERRORS[body?.error ?? ""] ?? "That didn't save. Try again.", emailed: 0 };
}

const emailedLine = (n: number) => (n === 0 ? "" : ` Emailed ${n} ${n === 1 ? "subscriber" : "subscribers"}.`);

function UpdateForm({ incident, onDone }: { incident: PageIncident; onDone: (m?: string) => void }) {
  const [state, setState] = useState<IncidentState>(incident.state === "investigating" ? "identified" : incident.state === "identified" ? "monitoring" : "resolved");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-2 grid gap-2 sm:grid-cols-[10rem_1fr]">
      <label className="text-xs text-zinc-400">State<select value={state} onChange={(e) => setState(e.target.value as IncidentState)} className={input}>{INCIDENT_STATES.map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}</select></label>
      <label className="text-xs text-zinc-400">Update (public)<textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} className={input} /></label>
      <div className="flex items-center gap-3 sm:col-span-2">
        <button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" onClick={async () => { const r = await send({ action: "update_incident", id: incident.id, state, message }); if (r.error) setError(r.error); else onDone(`${state === "resolved" ? "Resolved" : "Updated"} "${incident.title}".${emailedLine(r.emailed)}`); }}>{state === "resolved" ? "Post and resolve" : "Post update"}</button>
        <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => onDone()}>Cancel</button>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      </div>
    </div>
  );
}

export function PageIncidents({ page, services, data, canManage, onChanged }: { page: { id: string; slug: string; serviceIds: string[]; published: boolean }; services: Array<{ id: string; name: string }>; data: PageIncidentsData; canManage: boolean; onChanged: (m?: string) => void }) {
  const [posting, setPosting] = useState(false);
  const [updating, setUpdating] = useState<string | null>(null);
  const [form, setForm] = useState({ title: "", impact: "minor" as IncidentImpact, serviceIds: page.serviceIds, message: "" });
  const [error, setError] = useState<string | null>(null);
  if (data === null) return <p className="mt-2 text-xs text-zinc-400">Incidents couldn&apos;t be read right now.</p>;
  const mine = data.incidents.filter((i) => i.pageId === page.id);
  const open = mine.filter((i) => !i.resolvedAt);
  const subs = data.subscribers[page.id] ?? 0;
  const onPage = services.filter((s) => page.serviceIds.includes(s.id));
  return (
    <div className="mt-2 w-full text-xs">
      <p className="text-zinc-500">{open.length === 0 ? "No open incidents" : `${open.length} open ${open.length === 1 ? "incident" : "incidents"}`} · {subs} {subs === 1 ? "subscriber" : "subscribers"}{!page.published && " · not published, so nothing is emailed"}</p>
      {open.length > 0 && (
        <ul className="mt-2 space-y-2">
          {open.map((i) => (
            <li key={i.id} className="rounded-md border border-white/10 p-2">
              <p className="text-sm text-zinc-200">{i.title} <span className="text-xs text-zinc-400">· {IMPACT_LABEL[i.impact]} · {STATE_LABEL[(i.updates.at(-1)?.state ?? "investigating")]}</span></p>
              {i.updates.at(-1) && <p className="mt-0.5 text-zinc-400">{i.updates.at(-1)!.body}</p>}
              {canManage && (updating === i.id ? <UpdateForm incident={i} onDone={(m) => { setUpdating(null); if (m) onChanged(m); }} /> : <button type="button" className="mt-1 underline" onClick={() => setUpdating(i.id)}>Add update</button>)}
            </li>
          ))}
        </ul>
      )}
      {canManage && !posting && <button type="button" className="mt-2 underline" onClick={() => setPosting(true)}>Post an incident</button>}
      {posting && (
        <div className="mt-2 grid gap-2 rounded-md border border-white/10 p-2 sm:grid-cols-2">
          <label className="text-zinc-400 sm:col-span-2">Title (public)<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={input} placeholder="Checkout is slow for some customers" /></label>
          <label className="text-zinc-400">Impact<select value={form.impact} onChange={(e) => setForm({ ...form, impact: e.target.value as IncidentImpact })} className={input}><option value="minor">Minor: some people affected</option><option value="major">Major: down for most people</option></select></label>
          <fieldset className="text-zinc-400"><legend>Affects</legend><div className="mt-1 flex flex-wrap gap-3">{onPage.map((s) => <label key={s.id} className="flex items-center gap-1.5 text-zinc-200"><input type="checkbox" checked={form.serviceIds.includes(s.id)} onChange={(e) => setForm({ ...form, serviceIds: e.target.checked ? [...form.serviceIds, s.id] : form.serviceIds.filter((x) => x !== s.id) })} />{s.name}</label>)}</div></fieldset>
          <label className="text-zinc-400 sm:col-span-2">What&apos;s happening (public)<textarea value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} rows={3} className={input} /></label>
          <div className="flex items-center gap-3 sm:col-span-2">
            <button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" onClick={async () => { const r = await send({ action: "post_incident", pageId: page.id, ...form, state: "investigating" }); if (r.error) setError(r.error); else { setPosting(false); setError(null); setForm({ title: "", impact: "minor", serviceIds: page.serviceIds, message: "" }); onChanged(`Posted on /watch/${page.slug}.${emailedLine(r.emailed)}`); } }}>Post incident</button>
            <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => { setPosting(false); setError(null); }}>Cancel</button>
            {error && <p role="alert" className="text-rose-300">{error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
