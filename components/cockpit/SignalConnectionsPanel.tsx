"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SIGNAL_GROUPS, SIGNAL_PROVIDER_FORMS, signalGroup } from "../../desktop/src/lib/signalProviderForms";

type Form = (typeof SIGNAL_PROVIDER_FORMS)[number];
type Connected = { provider: string; lastValidated: string };

const ERRORS: Record<string, string> = {
  workspace_admin_required: "Only owners and admins can connect or disconnect tools.",
  governance_enrolled_connection_increase: "New connections wait while Governance is enrolled. Reconnecting an existing tool still works.",
  cross_origin_refused: "Open the cockpit from its own address and try again.",
};
const errorText = (code: string | undefined, label: string) =>
  ERRORS[code ?? ""] ?? (code?.endsWith("_connection_changed") ? `${label} changed while you were connecting. Try again.`
    : code === "credentials_required" ? `Enter every required field for ${label}.`
    : `${label} didn't accept these details. Check each field and that the key has the read access named in its label. Nothing was saved.`);

/**
 * Connect and disconnect read-only release-signal tools from the cockpit, with the same forms and server
 * checks as the desktop app's Settings → Release signals. Secrets are never pre-filled and are cleared after
 * every attempt.
 */
export function SignalConnectionsPanel(props: { connected: Connected[]; canManage: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState<Form | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string }>();
  const isConnected = (id: string) => props.connected.some((c) => c.provider === id);

  async function start(form: Form) {
    setOpen(form); setMessage(undefined);
    const defaults = Object.fromEntries(form.fields.filter((f) => f.options).map((f) => [f.name, f.options![0].value]));
    setValues(defaults);
    if (!isConnected(form.id)) return;
    // Pre-fill the saved non-secret settings, never a secret.
    const res = await fetch(`/api/control/signals/${form.id}/connection`, { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { data?: { settings?: Record<string, string | number> } } | null : null;
    const saved = body?.data?.settings ?? {};
    setValues({ ...defaults, ...Object.fromEntries(Object.entries(saved).filter(([k]) => form.fields.some((f) => f.name === k && !f.secret)).map(([k, v]) => [k, String(v)])) });
  }
  const clearSecrets = (form: Form) => setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !form.fields.some((f) => f.name === k && f.secret))));

  async function connect(form: Form) {
    setBusy(true); setMessage(undefined);
    try {
      const res = await fetch(`/api/control/signals/${form.id}/connection`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]))) }).catch(() => null);
      const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; data?: { inventoryCount?: number } } | null : null;
      if (res?.ok && body?.ok) { setOpen(null); setMessage({ tone: "ok", text: `${form.label} connected. ${body.data?.inventoryCount ?? 0} found on the first read.` }); router.refresh(); }
      else setMessage({ tone: "bad", text: errorText(body?.error, form.label) });
    } finally { clearSecrets(form); setBusy(false); }
  }
  async function disconnect(form: Form) {
    setBusy(true); setMessage(undefined);
    const res = await fetch(`/api/control/signals/${form.id}/connection`, { method: "DELETE" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setBusy(false);
    if (res?.ok && body?.ok) { setMessage({ tone: "ok", text: `${form.label} disconnected.` }); router.refresh(); }
    else setMessage({ tone: "bad", text: ERRORS[body?.error ?? ""] ?? `${form.label} could not be disconnected. Try again.` });
  }

  const connectedForms = SIGNAL_PROVIDER_FORMS.filter((f) => isConnected(f.id));
  const complete = open ? open.fields.every((f) => f.optional || (values[f.name] ?? "").trim().length > 0) : false;

  return (
    <div className="space-y-3">
      {connectedForms.length === 0 ? <p className="text-sm text-zinc-500">No release signals connected yet.</p> : (
        <ul className="divide-y divide-white/[0.07] border-y border-white/[0.07]">{connectedForms.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="text-sm text-zinc-100"><span aria-hidden="true" className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-400" />{f.label} <span className="text-xs text-emerald-300">Connected · read-only</span></p>
              <p className="mt-0.5 text-xs text-zinc-500">{f.purpose} · last checked {props.connected.find((c) => c.provider === f.id)?.lastValidated}</p>
            </div>
            {props.canManage && <span className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => void start(f)} className="rounded-md border border-white/12 px-2.5 py-1 text-xs text-zinc-200 disabled:opacity-50">Replace key</button>
              <button type="button" disabled={busy} onClick={() => void disconnect(f)} aria-label={`Disconnect ${f.label}`} className="rounded-md border border-white/12 px-2.5 py-1 text-xs text-zinc-200 disabled:opacity-50">Disconnect</button>
            </span>}
          </li>))}</ul>
      )}

      {props.canManage && !open && (
        <label className="block max-w-sm text-xs text-zinc-400">Connect a tool
          <select value="" onChange={(e) => { const f = SIGNAL_PROVIDER_FORMS.find((x) => x.id === e.target.value); if (f) void start(f); }} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100">
            <option value="">Choose a tool…</option>
            {SIGNAL_GROUPS.map((g) => <optgroup key={g} label={g}>{SIGNAL_PROVIDER_FORMS.filter((f) => signalGroup(f.id) === g).map((f) => <option key={f.id} value={f.id}>{f.label}{isConnected(f.id) ? " (connected)" : ""}</option>)}</optgroup>)}
          </select></label>
      )}
      {!props.canManage && <p className="text-xs text-zinc-500">Owners and admins connect tools, here or in the desktop app under Settings → Release signals.</p>}

      {props.canManage && open && (
        <form aria-label={`Connect ${open.label}`} onSubmit={(e) => { e.preventDefault(); void connect(open); }} className="max-w-xl space-y-3 rounded-lg border border-white/10 bg-[#111111] p-4">
          <div><p className="text-sm font-medium text-zinc-100">{open.label}</p><p className="text-xs text-zinc-500">{open.purpose}. V19 only reads; it never syncs, pages, resolves, mutes, toggles or runs anything.</p></div>
          {open.note && <p className="text-xs leading-5 text-zinc-400">{open.note}</p>}
          {open.fields.map((f) => (
            <label key={f.name} className="block text-xs text-zinc-400">{f.label}
              {f.options
                ? <select value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100">{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                : <input type={f.secret ? "password" : "text"} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} placeholder={f.placeholder} autoComplete="off" spellCheck={false} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100" />}
            </label>))}
          {message && <p role={message.tone === "bad" ? "alert" : "status"} className={`text-xs ${message.tone === "bad" ? "text-amber-300" : "text-emerald-300"}`}>{message.text}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !complete} className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-black disabled:opacity-50">{busy ? "Checking…" : isConnected(open.id) ? "Replace" : "Connect read-only"}</button>
            <button type="button" onClick={() => { clearSecrets(open); setOpen(null); }} className="rounded-md border border-white/12 px-3 py-1.5 text-xs text-zinc-200">Cancel</button>
          </div>
        </form>
      )}
      {message && !open && <p role={message.tone === "bad" ? "alert" : "status"} className={`text-xs ${message.tone === "bad" ? "text-amber-300" : "text-emerald-300"}`}>{message.text}</p>}
    </div>
  );
}
