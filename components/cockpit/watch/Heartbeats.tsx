"use client";
/**
 * Heartbeat checks for scheduled jobs on a Watch service: one line per heartbeat saying whether it is on time, late
 * or reported a failure, its last pings, and its address (shown once when made or renewed).
 */
import { useState } from "react";
import { STATE_WORDS, everyWords, type HeartbeatState } from "@/lib/watch/watchHeartbeats";

export type Heartbeat = { id: string; serviceId: string; name: string; everyMinutes: number; graceMinutes: number; enabled: boolean; state: HeartbeatState; lastOkAt: string | null; lastFailAt: string | null; downSince: string | null; dueBy: string; pings: Array<{ kind: string; at: string }> };

const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";
const TONE: Record<HeartbeatState, string> = { waiting: "text-zinc-400", up: "text-emerald-300", late: "text-rose-300", failed: "text-rose-300" };
const DOT: Record<string, string> = { ok: "bg-emerald-400", fail: "bg-rose-400", start: "bg-zinc-500" };
const ERRORS: Record<string, string> = {
  name_invalid: "Give the heartbeat a one-line name.", every_invalid: "How often the job runs: 1 minute to 30 days.", grace_invalid: "Grace: 1 to 1,440 minutes.",
  too_many_heartbeats: "A service holds at most 10 heartbeats.", heartbeats_not_installed: "Heartbeats aren't installed yet on this server.", heartbeat_not_saved: "The heartbeat didn't save. Try again.",
};

async function send(json: Record<string, unknown>): Promise<{ error: string | null; pingUrl?: string }> {
  const res = await fetch("/api/control/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) }).catch(() => null);
  const body = res ? ((await res.json().catch(() => null)) as { ok?: boolean; error?: string; pingUrl?: string } | null) : null;
  return res?.ok && body?.ok ? { error: null, pingUrl: body.pingUrl } : { error: ERRORS[body?.error ?? ""] ?? "That didn't save. Try again." };
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function line(h: Heartbeat): string {
  if (!h.enabled) return "Paused.";
  if (h.state === "failed") return `The job reported a failure ${h.lastFailAt ? when(h.lastFailAt) : ""}.`;
  if (h.state === "late") return `No good ping since ${h.lastOkAt ? when(h.lastOkAt) : "it was added"}; it was due by ${when(h.dueBy)}.`;
  if (h.state === "waiting") return `No ping yet. Due by ${when(h.dueBy)}.`;
  return `Last good ping ${when(h.lastOkAt!)}. Next due by ${when(h.dueBy)}.`;
}

function Form({ serviceId, hb, onDone }: { serviceId: string; hb: Heartbeat | null; onDone: (m?: string, url?: string) => void }) {
  const [name, setName] = useState(hb?.name ?? "");
  const [every, setEvery] = useState(String(hb?.everyMinutes ?? 60));
  const [grace, setGrace] = useState(String(hb?.graceMinutes ?? 10));
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-2 grid gap-2 sm:grid-cols-3">
      <label className="text-xs text-zinc-400">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nightly backup" className={input} /></label>
      <label className="text-xs text-zinc-400">Runs every (minutes)<input type="number" min={1} value={every} onChange={(e) => setEvery(e.target.value)} className={input} /></label>
      <label className="text-xs text-zinc-400">Grace (minutes)<input type="number" min={1} value={grace} onChange={(e) => setGrace(e.target.value)} className={input} /></label>
      <div className="flex items-center gap-3 sm:col-span-3">
        <button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" onClick={async () => { const r = await send({ action: "save_heartbeat", serviceId, id: hb?.id, name, everyMinutes: Number(every), graceMinutes: Number(grace), enabled: hb?.enabled ?? true }); if (r.error) setError(r.error); else onDone(hb ? `Saved "${name}".` : `Added "${name}".`, r.pingUrl); }}>{hb ? "Save" : "Add heartbeat"}</button>
        <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => onDone()}>Cancel</button>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      </div>
    </div>
  );
}

export function Heartbeats({ serviceId, heartbeats, canManage, onChanged }: { serviceId: string; heartbeats: Heartbeat[] | null; canManage: boolean; onChanged: (m: string) => void }) {
  const [form, setForm] = useState<Heartbeat | "new" | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  if (heartbeats === null) return <p className="mt-3 text-xs text-zinc-400">Heartbeats couldn't be loaded right now.</p>;
  const mine = heartbeats.filter((h) => h.serviceId === serviceId);
  const done = (m?: string, url?: string) => { setForm(null); if (url) setShown(url); if (m) onChanged(m); };
  return (
    <div className="mt-3">
      {mine.length > 0 && <p className="text-xs font-medium text-zinc-300">Scheduled jobs</p>}
      <ul className="mt-1 divide-y divide-white/5 text-xs">
        {mine.map((h) => (
          <li key={h.id} className="py-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p><span className="text-zinc-100">{h.name}</span> <span className="text-zinc-500">· {everyWords(h.everyMinutes)}, {h.graceMinutes} min grace</span> · <span className={TONE[h.state]}>{h.enabled ? STATE_WORDS[h.state] : "Paused"}</span></p>
              <span className="flex gap-0.5" aria-label="Last pings, newest first">{h.pings.map((p) => <span key={p.at} title={`${p.kind} ${when(p.at)}`} className={`h-2 w-2 rounded-full ${DOT[p.kind] ?? "bg-zinc-500"}`} />)}</span>
            </div>
            <p className="text-zinc-400">{line(h)}</p>
            {canManage && (
              <div className="mt-0.5 flex gap-3 text-zinc-400">
                <button type="button" className="underline" onClick={() => setForm(h)}>Edit</button>
                <button type="button" className="underline" onClick={async () => { const r = await send({ action: "save_heartbeat", serviceId, id: h.id, name: h.name, everyMinutes: h.everyMinutes, graceMinutes: h.graceMinutes, enabled: !h.enabled }); onChanged(r.error ?? (h.enabled ? `Paused "${h.name}".` : `Resumed "${h.name}".`)); }}>{h.enabled ? "Pause" : "Resume"}</button>
                <button type="button" className="underline" onClick={async () => { if (!confirm(`Give "${h.name}" a new address? The old one stops working at once.`)) return; const r = await send({ action: "rotate_heartbeat", id: h.id }); if (r.pingUrl) setShown(r.pingUrl); onChanged(r.error ?? `"${h.name}" has a new address.`); }}>New address</button>
                <button type="button" className="underline" onClick={async () => { if (!confirm(`Remove "${h.name}"?`)) return; const r = await send({ action: "delete_heartbeat", id: h.id }); onChanged(r.error ?? `Removed "${h.name}".`); }}>Remove</button>
              </div>
            )}
            {form && form !== "new" && form.id === h.id && <Form serviceId={serviceId} hb={h} onDone={done} />}
          </li>
        ))}
      </ul>
      {shown && (
        <div className="mt-2 rounded-md border border-white/10 bg-black/40 p-2 text-xs text-zinc-300">
          <p>Have the job call this address when it finishes. It is shown once; V19 keeps only a hash of it.</p>
          <code className="mt-1 block break-all font-mono text-zinc-100">curl -fsS {shown}</code>
          <p className="mt-1 text-zinc-400">Add <span className="font-mono">?status=fail</span> when the job fails, or <span className="font-mono">?status=start</span> when it starts.</p>
          <div className="mt-1 flex gap-3"><button type="button" className="underline" onClick={() => navigator.clipboard?.writeText(shown).then(() => onChanged("Copied the address."), () => undefined)}>Copy</button><button type="button" className="underline" onClick={() => setShown(null)}>Done</button></div>
        </div>
      )}
      {form === "new" && <Form serviceId={serviceId} hb={null} onDone={done} />}
      {canManage && !form && mine.length < 10 && <button type="button" className="mt-1 text-xs text-zinc-400 underline" onClick={() => setForm("new")}>Add a heartbeat for a scheduled job</button>}
    </div>
  );
}
