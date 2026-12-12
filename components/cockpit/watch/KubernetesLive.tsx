"use client";

/**
 * Cockpit Watch → Kubernetes. For each cluster running the V19 Kubernetes agent (outbound only, read-only):
 * health per object and drift against the manifests V19 approved, worst first. Roles that may apply changes can
 * forget a cluster V19 no longer hears from (POST /api/control/kubernetes, audited kubernetes_agent.*).
 */
import { useCallback, useEffect, useState } from "react";
import { KUBE_DRIFT_LABEL, KUBE_HEALTH_LABEL, REVISION_LABEL, type KubeDrift, type KubeHealth, type RevisionState } from "@/lib/kubeLive/kubeLiveLabels";
import type { ClusterView, LiveObjectView } from "@/lib/kubeLive/kubeLiveStore";

type Data = { canManage: boolean; clusters: ClusterView[] };
const HEALTH_DOT: Record<KubeHealth, string> = { healthy: "bg-emerald-400", progressing: "bg-zinc-300", degraded: "bg-rose-400", unknown: "bg-zinc-500" };
const DRIFT_TONE: Record<KubeDrift, string> = { in_sync: "text-emerald-300", drifted: "text-rose-300", missing: "text-rose-300", not_approved: "text-zinc-300", not_checked: "text-zinc-500" };
const REVISION_TONE: Record<RevisionState, string> = { approved: "text-emerald-300", other_revision: "text-rose-300", no_gate: "text-zinc-300", not_known: "text-zinc-500" };
const FIRST = 25;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function KubernetesLive() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch("/api/control/kubernetes", { cache: "no-store" }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { ok?: boolean; data?: Data } | null;
    if (json?.ok && json.data) { setData(json.data); setError(null); } else setError("Kubernetes live status could not be loaded right now. It is not empty; V19 could not read it.");
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30_000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <section aria-labelledby="kube-live-heading" className="mt-8 rounded-xl border border-white/10 p-4">
      <h2 id="kube-live-heading" className="text-base font-semibold text-zinc-100">Kubernetes</h2>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-zinc-400">
        The V19 Kubernetes agent runs in your cluster with read-only permissions and sends V19 what is running every 30 seconds. V19 never connects to the cluster, holds no kubeconfig and never reads Secrets. Each object gets its health and a comparison with the manifest V19 approved, for the fields that manifest sets.
      </p>
      {error && <p className="mt-3 text-sm text-zinc-400">{error}</p>}
      {data && !data.clusters.length && <Setup />}
      {data?.clusters.map((c) => <Cluster key={c.id} cluster={c} canManage={data.canManage} onChanged={load} />)}
    </section>
  );
}

function Setup() {
  return (
    <div className="mt-4 text-sm leading-6 text-zinc-300">
      <p>No cluster reports yet. Create an API key with the <span className="font-mono">change:observe</span> permission, then install the agent with Helm:</p>
      <pre className="mt-2 overflow-x-auto rounded-md border border-white/10 bg-black p-3 font-mono text-xs text-zinc-200">{`kubectl create namespace v19
kubectl -n v19 create secret generic v19-agent --from-literal=api-key=<your key>
helm install v19-agent ./deploy/kubernetes/v19-agent -n v19 \\
  --set clusterName=prod-eu --set environment=production`}</pre>
      <p className="mt-2 text-zinc-400">Use the same cluster name as in your V19 gate Jobs, so V19 can tell which revisions it approved there. <a href="/docs/agent-gateway#kubernetes-agent" className="underline underline-offset-4 hover:text-zinc-200">How the agent works</a>.</p>
    </div>
  );
}

function Cluster({ cluster: c, canManage, onChanged }: { cluster: ClusterView; canManage: boolean; onChanged: () => Promise<void> }) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = all ? c.objects : c.objects.slice(0, FIRST);
  const forget = async () => {
    setBusy(true); setError(null);
    const res = await fetch("/api/control/kubernetes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "forget_cluster", clusterId: c.id }) }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { ok?: boolean } | null;
    setBusy(false);
    if (json?.ok) await onChanged(); else setError("The cluster could not be removed. Try again.");
  };
  const sources = c.approved.sources;
  return (
    <div className="mt-5 border-t border-white/5 pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-100">{c.name}{c.environment ? <span className="font-normal text-zinc-400"> · {c.environment}</span> : null}</h3>
        <span className="text-xs text-zinc-500">Agent {c.agentVersion} · last report {when(c.lastReportAt)}</span>
      </div>
      <p className="mt-1 text-sm text-zinc-200">{c.sentence}</p>
      {!c.live && <p className="mt-1 text-sm text-zinc-400">{c.freshness}</p>}
      <p className="mt-1 text-xs leading-5 text-zinc-500">
        {sources.length
          ? <>Compared with {sources.map((s) => `${s.repository} at ${s.commit.slice(0, 7)}`).join(", ")} ({sources[0].how === "gate" ? "the newest commits a V19 gate let through here" : "the last successful V19 deploy to this environment"}).{c.approved.read === "partial" ? " Some manifests at those commits could not be read, so objects V19 found no manifest for are not checked." : c.approved.read === "unreadable" ? " V19 could not read those manifests right now." : ""}</>
          : "V19 has approved nothing for this cluster yet, so nothing is compared. Ask a V19 gate before each rollout, or name the cluster's environment in the agent."}
        {c.namespaces.length ? ` Watching ${c.namespaces.join(", ")}.` : " Watching every namespace except the system ones."}
        {c.unreadable.length ? ` The agent may not read ${c.unreadable.join(", ")}.` : ""}
        {c.truncated ? " The cluster has more objects than the agent sends; some are left out." : ""}
      </p>
      {canManage && !c.live && <button type="button" disabled={busy} onClick={() => void forget()} className="mt-2 rounded-md border border-white/15 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-50">Forget this cluster</button>}
      {error && <p className="mt-1 text-xs text-rose-300">{error}</p>}
      {c.missing.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Approved but not in the cluster</p>
          <ul className="mt-1 text-sm text-zinc-300">
            {c.missing.map((m) => <li key={`${m.kind}/${m.namespace}/${m.name}`}>{m.kind} {m.namespace ? `${m.namespace}/` : ""}{m.name} <span className="text-zinc-500">({m.file} at {m.commit.slice(0, 7)})</span></li>)}
          </ul>
        </div>
      )}
      <ul className="mt-3 divide-y divide-white/5">
        {shown.map((o) => <ObjectRow key={`${o.kind}/${o.namespace}/${o.name}`} o={o} />)}
      </ul>
      {c.objects.length > FIRST && <button type="button" onClick={() => setAll(!all)} className="mt-2 text-xs text-zinc-400 underline underline-offset-4 hover:text-zinc-200">{all ? "Show fewer" : `Show all ${c.objects.length}`}</button>}
    </div>
  );
}

function ObjectRow({ o }: { o: LiveObjectView }) {
  return (
    <li className="py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 text-zinc-200"><span aria-hidden className={`h-2 w-2 rounded-full ${HEALTH_DOT[o.health]}`} />{KUBE_HEALTH_LABEL[o.health]}</span>
        <span className="font-mono text-xs text-zinc-100">{o.kind} {o.namespace ? `${o.namespace}/` : ""}{o.name}</span>
        {o.revision
          ? <span className={`text-xs ${REVISION_TONE[o.revision.state]}`}>{REVISION_LABEL[o.revision.state]}</span>
          : <span className={`text-xs ${DRIFT_TONE[o.drift]}`}>{KUBE_DRIFT_LABEL[o.drift]}</span>}
      </div>
      <p className="mt-0.5 text-xs leading-5 text-zinc-400">{o.healthReason} {o.revision ? o.revision.sentence : o.driftSentence}</p>
      {o.driftPaths.length > 0 && <p className="mt-0.5 font-mono text-xs text-zinc-500">{o.driftPaths.join(" · ")}</p>}
      {o.warnings.length > 0 && <ul className="mt-0.5 text-xs text-zinc-500">{o.warnings.slice(0, 3).map((w, i) => <li key={i}>{w.reason}: {w.message}</li>)}</ul>}
    </li>
  );
}
