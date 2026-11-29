"use client";

/** /admin/status — publish incidents and updates on the public /status page. */
import { useCallback, useEffect, useState } from "react";

interface Update { id: string; status: string; body: string; createdAt: string }
interface Incident { id: string; title: string; impact: string; status: string; startedAt: string; updates: Update[] }
const STATUSES = ["investigating", "identified", "monitoring", "resolved"] as const;
const IMPACTS = ["minor", "major", "critical"] as const;
const input = "w-full rounded-md border border-white/10 bg-black/30 px-2.5 py-1.5 text-sm text-zinc-100";

export default function StatusAdminPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ title: "", impact: "minor", status: "investigating", components: "", body: "" });
  const [updates, setUpdates] = useState<Record<string, { status: string; body: string }>>({});
  const load = useCallback(() => { void fetch("/api/admin/status/incidents").then((r) => r.json()).then((j) => { if (j.ok) setIncidents(j.data.incidents); }); }, []);
  useEffect(() => { load(); }, [load]);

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
