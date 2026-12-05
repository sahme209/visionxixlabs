"use client";

/** /admin/status — publish incidents and updates, and schedule maintenance, on the public /status page. */
import { useCallback, useEffect, useState } from "react";
import { STATUS_COMPONENTS } from "@/lib/status/statusComponents";

interface Update { id: string; status: string; body: string; createdAt: string }
interface Incident { id: string; title: string; impact: string; status: string; startedAt: string; updates: Update[] }
const STATUSES = ["investigating", "identified", "monitoring", "resolved"] as const;
const IMPACTS = ["minor", "major", "critical"] as const;
interface Maintenance { id: string; title: string; status: string; components: string[]; scheduledFor: string; scheduledUntil: string }
const MAINTENANCE_ERRORS: Record<string, string> = { starts_in_past: "The start is in the past.", ends_before_start: "The end must be after the start.", too_long: "A window can be at most 24 hours.", too_far_ahead: "A window can start at most 90 days ahead." };
/** A datetime-local value read as UTC, as the form says. */
const asUtc = (v: string) => (v ? `${v.length === 16 ? `${v}:00` : v}Z` : "");
const input = "w-full rounded-md border border-white/10 bg-black/30 px-2.5 py-1.5 text-sm text-zinc-100";

export default function StatusAdminPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ title: "", impact: "minor", status: "investigating", components: "", body: "" });
  const [updates, setUpdates] = useState<Record<string, { status: string; body: string }>>({});
  const load = useCallback(() => { void fetch("/api/admin/status/incidents").then((r) => r.json()).then((j) => { if (j.ok) setIncidents(j.data.incidents); }); }, []);
  useEffect(() => { load(); }, [load]);
  const [maintenance, setMaintenance] = useState<Maintenance[]>([]);
  const [mForm, setMForm] = useState({ title: "", body: "", start: "", end: "", components: [] as string[] });
  const loadMaintenance = useCallback(() => { void fetch("/api/admin/status/maintenance").then((r) => r.json()).then((j) => { if (j.ok) setMaintenance(j.data.maintenance); }); }, []);
  useEffect(() => { loadMaintenance(); }, [loadMaintenance]);

  async function schedule() {
    const res = await fetch("/api/admin/status/maintenance", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: mForm.title, body: mForm.body, components: mForm.components, scheduledFor: asUtc(mForm.start), scheduledUntil: asUtc(mForm.end) }) });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? "Maintenance scheduled. Subscribers are being told." : MAINTENANCE_ERRORS[j.error as string] ?? "Not scheduled. Check the fields.");
    if (res.ok) { setMForm({ title: "", body: "", start: "", end: "", components: [] }); loadMaintenance(); }
  }
  async function cancel(id: string) {
    const res = await fetch(`/api/admin/status/maintenance/${encodeURIComponent(id)}/cancel`, { method: "POST" });
    setMsg(res.ok ? "Maintenance cancelled. Subscribers are being told." : "It could not be cancelled (already over?).");
    loadMaintenance();
  }

  async function create() {
    const res = await fetch("/api/admin/status/incidents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: form.title, impact: form.impact, status: form.status, body: form.body, components: form.components.split(",").map((s) => s.trim()).filter(Boolean) }) });
    setMsg(res.ok ? "Incident published." : "Not published. Check the fields.");
    if (res.ok) { setForm({ title: "", impact: "minor", status: "investigating", components: "", body: "" }); load(); }
  }
  async function addUpdate(id: string) {
    const u = updates[id] ?? { status: "monitoring", body: "" };
    const res = await fetch(`/api/admin/status/incidents/${encodeURIComponent(id)}/updates`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(u) });
    setMsg(res.ok ? "Update published." : "Update not published.");
    if (res.ok) { setUpdates((m) => ({ ...m, [id]: { status: "monitoring", body: "" } })); load(); }
  }

  return (
    <div className="relative z-10 mx-auto max-w-3xl px-4 py-10 text-zinc-200">
      <h1 className="text-2xl font-semibold">Status incidents</h1>
      <p className="mt-1 text-sm text-zinc-400">Everything here is public on <a className="underline" href="/status">/status</a> and in the Atom feed.</p>
      <section className="mt-6 space-y-2 rounded-xl border border-white/10 p-4">
        <h2 className="font-medium">New incident</h2>
        <input aria-label="Title" className={input} placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        <div className="flex gap-2">
          <select aria-label="Impact" className={input} value={form.impact} onChange={(e) => setForm({ ...form, impact: e.target.value })}>{IMPACTS.map((i) => <option key={i}>{i}</option>)}</select>
          <select aria-label="Status" className={input} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{STATUSES.map((i) => <option key={i}>{i}</option>)}</select>
        </div>
        <input aria-label="Affected component ids" className={input} placeholder="Affected component ids, comma separated (optional)" value={form.components} onChange={(e) => setForm({ ...form, components: e.target.value })} />
        <textarea aria-label="First update" className={input} rows={3} placeholder="What customers should know" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
        <button type="button" className="rounded-md bg-white px-3 py-1.5 text-sm text-black disabled:opacity-50" disabled={form.title.trim().length < 4 || form.body.trim().length < 4} onClick={() => void create()}>Publish</button>
      </section>
      <section className="mt-6 space-y-2 rounded-xl border border-white/10 p-4">
        <h2 className="font-medium">Schedule maintenance</h2>
        <p className="text-xs text-zinc-400">It starts and finishes on its own at these times, emails subscribers when announced, an hour before, at the start and at the end, and no automatic incident opens for the chosen components during the window.</p>
        <input aria-label="Maintenance title" className={input} placeholder="Title" value={mForm.title} onChange={(e) => setMForm({ ...mForm, title: e.target.value })} />
        <div className="flex gap-2">
          <label className="flex-1 text-xs text-zinc-400">Starts (UTC)<input type="datetime-local" className={input} value={mForm.start} onChange={(e) => setMForm({ ...mForm, start: e.target.value })} /></label>
          <label className="flex-1 text-xs text-zinc-400">Ends (UTC)<input type="datetime-local" className={input} value={mForm.end} onChange={(e) => setMForm({ ...mForm, end: e.target.value })} /></label>
        </div>
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="mb-1 text-xs text-zinc-400">Affected components</legend>
          {Object.entries(STATUS_COMPONENTS).map(([id, label]) => (
            <label key={id} className="flex items-center gap-1.5">
              <input type="checkbox" checked={mForm.components.includes(id)} onChange={(e) => setMForm({ ...mForm, components: e.target.checked ? [...mForm.components, id] : mForm.components.filter((c) => c !== id) })} />
              {label}
            </label>
          ))}
        </fieldset>
        <textarea aria-label="What customers should know" className={input} rows={3} placeholder="What changes and what customers might notice" value={mForm.body} onChange={(e) => setMForm({ ...mForm, body: e.target.value })} />
        <button type="button" className="rounded-md bg-white px-3 py-1.5 text-sm text-black disabled:opacity-50" disabled={mForm.title.trim().length < 4 || mForm.body.trim().length < 4 || !mForm.start || !mForm.end} onClick={() => void schedule()}>Schedule</button>
        {maintenance.length > 0 && <ul className="mt-3 space-y-1 text-sm text-zinc-300">
          {maintenance.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-2">
              <span>{m.title} <span className="text-xs text-zinc-400">· {m.status} · {new Date(m.scheduledFor).toISOString().slice(0, 16).replace("T", " ")} UTC</span></span>
              {(m.status === "scheduled" || m.status === "in_progress") && <button type="button" className="rounded-md border border-white/15 px-2 py-0.5 text-xs" onClick={() => void cancel(m.id)}>Cancel</button>}
            </li>
          ))}
        </ul>}
      </section>
      {msg && <p role="status" className="mt-3 text-sm text-zinc-300">{msg}</p>}
      <section className="mt-8 space-y-4">
        {incidents.map((i) => (
          <article key={i.id} className="rounded-xl border border-white/10 p-4">
            <p className="font-medium">{i.title} <span className="text-xs text-zinc-400">· {i.impact} · {i.status}</span></p>
            <ul className="mt-2 space-y-1 text-sm text-zinc-400">{i.updates.map((u) => <li key={u.id}>{new Date(u.createdAt).toLocaleString()} · {u.status}: {u.body}</li>)}</ul>
            {i.status !== "resolved" && <div className="mt-3 flex gap-2">
              <select aria-label="Update status" className={input + " max-w-40"} value={updates[i.id]?.status ?? "monitoring"} onChange={(e) => setUpdates((m) => ({ ...m, [i.id]: { status: e.target.value, body: m[i.id]?.body ?? "" } }))}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
              <input aria-label="Update text" className={input} placeholder="Update" value={updates[i.id]?.body ?? ""} onChange={(e) => setUpdates((m) => ({ ...m, [i.id]: { status: m[i.id]?.status ?? "monitoring", body: e.target.value } }))} />
              <button type="button" className="rounded-md border border-white/15 px-3 text-sm" onClick={() => void addUpdate(i.id)}>Post</button>
            </div>}
          </article>
        ))}
      </section>
    </div>
  );
}
