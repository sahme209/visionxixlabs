import { useEffect, useRef, useState } from "react";
import { CalendarClock } from "lucide-react";
import { desktopClient, type BatchConnectionState } from "../lib/desktopClient";
import { BATCH_SCHEDULERS, type BatchSchedulerInfo } from "../lib/batchSchedulers";
import { humanError } from "../lib/errorMessages";

/**
 * Batch scheduler connections beside Airflow: Control-M, Databricks Jobs,
 * Kubernetes CronJobs, Prefect, Dagster and Argo Workflows.
 * Connecting validates with one bounded read on the server. A connection is
 * read-only unless "Allow run now, pause and resume" is ticked; even then every
 * action is taken in Batches → Other schedulers with a reason and an evidence record.
 * "Page On-call when a job fails" switches on the server's 5-minute scheduler watch for that connection.
 * The token field is never pre-filled and is cleared after every attempt.
 */
export function BatchProviderConnections() {
  return (
    <section aria-labelledby="batch-providers-title" className="mt-8 rounded-2xl border border-white/[0.07] bg-white/[0.018] p-6">
      <div className="flex items-center gap-3">
        <CalendarClock className="h-5 w-5 text-zinc-200" aria-hidden="true" />
        <div>
          <h2 id="batch-providers-title" className="text-base font-medium">Batch schedulers</h2>
          <p className="mt-1 text-sm text-zinc-400">Connect the schedulers your batch jobs run on. Jobs and runs appear in Batches → Other schedulers. Connections are read-only unless you allow run now, pause and resume.</p>
        </div>
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-3">{BATCH_SCHEDULERS.map((p) => <ProviderCard key={p.id} provider={p} />)}</div>
    </section>
  );
}

function ProviderCard({ provider }: { provider: BatchSchedulerInfo }) {
  const [state, setState] = useState<BatchConnectionState | null>(null);
  const [baseUrl, setBaseUrl] = useState(""); const [token, setToken] = useState(""); const [namespace, setNamespace] = useState(""); const [ca, setCa] = useState("");
  const [allowActions, setAllowActions] = useState(false);
  const [pageOnFailure, setPageOnFailure] = useState(false);
  const [busy, setBusy] = useState(false); const [notice, setNotice] = useState<string | null>(null);
  // Once the user connects or disconnects, a slower initial status read must not overwrite the newer state.
  const acted = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => desktopClient.batchConnection(provider.id)).then((r) => {
      if (cancelled || acted.current) return;
      if (r.ok) { setState(r.data); if (r.data.baseUrl) setBaseUrl(r.data.baseUrl); if (r.data.namespace) setNamespace(r.data.namespace); setAllowActions(r.data.authority === "governed_actions"); setPageOnFailure(r.data.pageOnFailure === true); }
    }).catch(() => { /* shown as not connected */ });
    return () => { cancelled = true; };
  }, [provider.id]);

  const canConnect = baseUrl.startsWith("https://") && token.trim().length > 0 && (!provider.namespace || /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(namespace));
  async function connect() {
    acted.current = true;
    setBusy(true); setNotice(null);
    try {
      const r = await desktopClient.saveBatchConnection(provider.id, { baseUrl: baseUrl.trim(), token: token.trim(), ...(provider.namespace ? { namespace } : {}), ...(provider.ca && ca.trim() ? { ca: ca.trim() } : {}), allowActions, pageOnFailure });
      if (r.ok) { setState(r.data); setNotice(`Connected. ${r.data.inventoryCount ?? 0} found on the first page.`); } else setNotice(`Could not connect. ${humanError(r.error, "Check the URL, namespace and token, then try again.")}`);
    } finally { setToken(""); setBusy(false); }
  }
  async function disconnect() {
    acted.current = true;
    setBusy(true); setNotice(null);
    try {
      const r = await desktopClient.disconnectBatchConnection(provider.id);
      if (r.ok) { setState({ provider: provider.id, status: "revoked", connected: false, authority: "observation_only" }); setNotice("Disconnected."); } else setNotice(`Could not disconnect. ${humanError(r.error, "Try again shortly.")}`);
    } finally { setBusy(false); }
  }

  const id = `batch-${provider.id}`;
  const status = !state?.connected ? "Not connected" : `${state.authority === "governed_actions" ? "Connected · actions allowed" : "Connected · read-only"}${state.pageOnFailure ? " · pages On-call" : ""}`;
  return (
    <article aria-labelledby={`${id}-title`} className="rounded-xl border border-white/[0.07] p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id={`${id}-title`} className="text-sm font-medium text-zinc-100">{provider.label}</h3>
        <span className={`text-xs ${state?.connected ? "text-emerald-300" : "text-zinc-500"}`}>{status}</span>
      </div>
      <label htmlFor={`${id}-url`} className="mt-3 block text-xs text-zinc-400">{provider.urlLabel}</label>
      <input id={`${id}-url`} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={provider.urlHint} autoComplete="off" spellCheck={false} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm" />
      {provider.namespace && <>
        <label htmlFor={`${id}-ns`} className="mt-3 block text-xs text-zinc-400">Namespace</label>
        <input id={`${id}-ns`} value={namespace} onChange={(e) => setNamespace(e.target.value.trim())} placeholder="batch" autoComplete="off" spellCheck={false} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm" />
      </>}
      <label htmlFor={`${id}-token`} className="mt-3 block text-xs text-zinc-400">{provider.tokenLabel}</label>
      <input id={`${id}-token`} type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" aria-describedby={`${id}-token-help`} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm" />
      <p id={`${id}-token-help`} className="mt-1 text-xs leading-4 text-zinc-500">{provider.tokenHelp}</p>
      {provider.ca && <>
        <label htmlFor={`${id}-ca`} className="mt-3 block text-xs text-zinc-400">Cluster CA certificate <span className="text-zinc-500">(optional)</span></label>
        <textarea id={`${id}-ca`} value={ca} onChange={(e) => setCa(e.target.value)} rows={2} placeholder={state?.customCa ? "Saved. Paste again to replace it." : "-----BEGIN CERTIFICATE-----"} spellCheck={false} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs" />
      </>}
      <label className="mt-3 flex items-start gap-2 text-xs text-zinc-300">
        <input type="checkbox" checked={allowActions} onChange={(e) => setAllowActions(e.target.checked)} className="mt-0.5" />
        <span>Allow run now, {provider.pauseVerb.toLowerCase()} and {provider.resumeVerb.toLowerCase()} from Batches. Also lets people stop a running run. Each action needs deploy permission and a reason, and is recorded as evidence.</span>
      </label>
      <label className="mt-2 flex items-start gap-2 text-xs text-zinc-300">
        <input type="checkbox" checked={pageOnFailure} onChange={(e) => setPageOnFailure(e.target.checked)} className="mt-0.5" />
        <span>Page On-call when a job fails. V19 checks every 5 minutes, opens an incident in Tickets and closes it when the job next succeeds.</span>
      </label>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={busy || !canConnect} onClick={() => void connect()} aria-label={busy ? undefined : `${state?.connected ? "Replace" : "Connect"} ${provider.label}`} className="btn-primary">{busy ? "Validating…" : state?.connected ? "Replace" : "Connect"}</button>
        {state?.connected && <button type="button" disabled={busy} onClick={() => void disconnect()} className="btn-secondary">Disconnect</button>}
      </div>
      {notice && <p role="status" className="mt-3 text-xs text-zinc-400">{notice}</p>}
    </article>
  );
}
