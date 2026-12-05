import { useEffect, useRef, useState } from "react";
import { Eye } from "lucide-react";
import { desktopClient, type SignalConnectionState } from "../lib/desktopClient";
import { SIGNAL_GROUPS, SIGNAL_PROVIDER_FORMS, signalGroup } from "../lib/signalProviderForms";

/**
 * Read-only signal connections: GitOps controllers, incident tools, error tracking, monitoring and
 * feature flags. Connecting validates with one bounded read on the server and grants observation only:
 * nothing here can sync, page, resolve, mute or toggle. Secret fields are never pre-filled and are cleared
 * after every attempt.
 */
export { SIGNAL_GROUPS, SIGNAL_PROVIDER_FORMS, signalGroup, type SignalGroup } from "../lib/signalProviderForms";

export function SignalProviderConnections() {
  return (
    <section aria-labelledby="signal-providers-title" className="mt-8 rounded-2xl border border-white/[0.07] bg-white/[0.018] p-6">
      <div className="flex items-center gap-3">
        <Eye className="h-5 w-5 text-zinc-200" aria-hidden="true" />
        <div>
          <h2 id="signal-providers-title" className="text-base font-medium">Release signals</h2>
          <p className="mt-1 text-sm text-zinc-400">Read-only. V19 reads GitOps state, incidents, errors, monitors, cloud alarms, flags and CI results to show beside releases; it never syncs, pages, resolves, mutes, toggles or runs anything.</p>
        </div>
      </div>
      {SIGNAL_GROUPS.map((g) => (
        <div key={g} className="mt-6">
          <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500">{g}</h3>
          <div className="mt-3 grid gap-3 lg:grid-cols-3">{SIGNAL_PROVIDER_FORMS.filter((p) => signalGroup(p.id) === g).map((p) => <SignalCard key={p.id} provider={p} />)}</div>
        </div>
      ))}
    </section>
  );
}

function SignalCard({ provider }: { provider: (typeof SIGNAL_PROVIDER_FORMS)[number] }) {
  const [state, setState] = useState<SignalConnectionState | null>(null);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(provider.fields.filter((f) => f.options).map((f) => [f.name, f.options![0].value])));
  const [busy, setBusy] = useState(false); const [notice, setNotice] = useState<string | null>(null);
  /** "checking" until the first read answers; "unknown" when it can't, so a failed read never reads as "Not connected". */
  const [read, setRead] = useState<"checking" | "done" | "unknown">("checking");
  const acted = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => desktopClient.signalConnection(provider.id)).then((r) => {
      if (cancelled || acted.current) return;
      if (!r.ok) { setRead("unknown"); return; }
      setRead("done");
      setState(r.data);
      const saved = r.data.settings ?? {};
      setValues((v) => ({ ...v, ...Object.fromEntries(Object.entries(saved).filter(([k]) => provider.fields.some((f) => f.name === k && !f.secret)).map(([k, val]) => [k, String(val === "de" ? "eu" : val)])) }));
    }).catch(() => { if (!cancelled && !acted.current) setRead("unknown"); });
    return () => { cancelled = true; };
  }, [provider]);
  const complete = provider.fields.every((f) => f.optional || (values[f.name] ?? "").trim().length > 0);
  const clearSecrets = () => setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !provider.fields.some((f) => f.name === k && f.secret))));
  async function connect() {
    acted.current = true; setBusy(true); setNotice(null);
    try {
      const r = await desktopClient.saveSignalConnection(provider.id, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])));
      if (r.ok) { setRead("done"); setState(r.data); setNotice(`Connected. ${r.data.inventoryCount ?? 0} found on the first read.`); } else setNotice(`Could not connect (${r.error ?? "error"}).`);
    } finally { clearSecrets(); setBusy(false); }
  }
  async function disconnect() {
    acted.current = true; setBusy(true); setNotice(null);
    try {
      const r = await desktopClient.disconnectSignalConnection(provider.id);
      if (r.ok) { setRead("done"); setState({ provider: provider.id, status: "revoked", connected: false, authority: "observation_only" }); setNotice("Disconnected."); } else setNotice(`Could not disconnect (${r.error ?? "error"}).`);
    } finally { setBusy(false); }
  }
  const id = `signal-${provider.id}`;
  return (
    <article aria-labelledby={`${id}-title`} className="rounded-xl border border-white/[0.07] p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h4 id={`${id}-title`} className="text-sm font-medium text-zinc-100">{provider.label}</h4>
        <span className={`text-xs ${state?.connected ? "text-emerald-300" : read === "unknown" ? "text-amber-300" : "text-zinc-500"}`}>{state?.connected ? "Connected · read-only" : read === "checking" ? "Checking…" : read === "unknown" ? "Couldn't check" : "Not connected"}</span>
      </div>
      <p className="mt-1 text-xs text-zinc-500">{provider.purpose}</p>
      {provider.note && <p className="mt-2 text-xs leading-5 text-zinc-400">{provider.note}</p>}
      {provider.fields.map((f) => (
        <div key={f.name}>
          <label htmlFor={`${id}-${f.name}`} className="mt-3 block text-xs text-zinc-400">{f.label}</label>
          {f.options
            ? <select id={`${id}-${f.name}`} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm">{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            : <input id={`${id}-${f.name}`} type={f.secret ? "password" : "text"} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} placeholder={f.placeholder} autoComplete="off" spellCheck={false} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm" />}
        </div>))}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={busy || !complete} onClick={() => void connect()} className="btn-primary">{busy ? "Validating…" : state?.connected ? "Replace" : "Connect read-only"}</button>
        {state?.connected && <button type="button" disabled={busy} onClick={() => void disconnect()} className="btn-secondary">Disconnect</button>}
      </div>
      {notice && <p role="status" className="mt-3 text-xs text-zinc-400">{notice}</p>}
    </article>
  );
}
