import { useState } from "react";
import { kubernetesRolloutWorkflow, ROLLOUT_STRATEGIES, type RolloutStrategy } from "../../../lib/releaseops/kubernetesRolloutTemplates";

/**
 * Pick how a Kubernetes deploy rolls out (rolling, blue/green or canary) and get the workflow to commit.
 * The workflow is generated here, on this device; V19 dispatches it like any workflow target, so every
 * gate still applies. Cluster access stays in your CI (a KUBE_CONFIG repository secret).
 */
export function RolloutStrategyHelper({ onUseWorkflow }: { onUseWorkflow?: (filename: string) => void }) {
  const [strategy, setStrategy] = useState<RolloutStrategy>("rolling");
  const [namespace, setNamespace] = useState("default");
  const [deployment, setDeployment] = useState("");
  const [container, setContainer] = useState("");
  const [canaryReplicas, setCanaryReplicas] = useState(1);
  const [observeMinutes, setObserveMinutes] = useState(5);
  const [copied, setCopied] = useState<string | null>(null);
  const result = deployment && container ? kubernetesRolloutWorkflow({ strategy, namespace, deployment, container, canaryReplicas, observeMinutes }) : null;
  const input = "rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200";

  async function copy(yaml: string) {
    try { await navigator.clipboard.writeText(yaml); setCopied("Copied. Commit it to .github/workflows/ in the repository."); }
    catch { setCopied("Couldn't copy automatically. Select the text below and copy it."); }
  }

  return (
    <details className="mt-3 rounded-lg border border-white/8 p-3 text-[12px]">
      <summary className="cursor-pointer text-zinc-300">Rollout strategy (Kubernetes)</summary>
      <fieldset className="mt-2">
        <legend className="text-[11px] text-zinc-500">How the new version replaces the old one</legend>
        <div className="mt-1 space-y-1">
          {ROLLOUT_STRATEGIES.map((s) => (
            <label key={s.id} className="flex items-start gap-2 text-zinc-300">
              <input type="radio" name="rollout-strategy" value={s.id} checked={strategy === s.id} onChange={() => setStrategy(s.id)} className="mt-0.5" />
              <span><span className="text-zinc-200">{s.label}</span><span className="block text-[11px] text-zinc-500">{s.summary}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label className="text-[11px] text-zinc-500">Kubernetes namespace<input value={namespace} onChange={(e) => setNamespace(e.target.value)} spellCheck={false} className={`mt-1 block w-full ${input}`} /></label>
        <label className="text-[11px] text-zinc-500">Kubernetes deployment<input aria-label="Kubernetes deployment name" value={deployment} onChange={(e) => setDeployment(e.target.value)} placeholder="web" spellCheck={false} className={`mt-1 block w-full ${input}`} /></label>
        <label className="text-[11px] text-zinc-500">Kubernetes container<input aria-label="Kubernetes container name" value={container} onChange={(e) => setContainer(e.target.value)} placeholder="web" spellCheck={false} className={`mt-1 block w-full ${input}`} /></label>
        {strategy === "v19_canary" && <label className="text-[11px] text-zinc-500">Canary pods<input type="number" min={1} max={10} value={canaryReplicas} onChange={(e) => setCanaryReplicas(Number(e.target.value))} className={`mt-1 block w-full ${input}`} /></label>}
        {strategy === "canary" && <>
          <label className="text-[11px] text-zinc-500">Canary pods<input type="number" min={1} max={10} value={canaryReplicas} onChange={(e) => setCanaryReplicas(Number(e.target.value))} className={`mt-1 block w-full ${input}`} /></label>
          <label className="text-[11px] text-zinc-500">Watch for (minutes)<input type="number" min={1} max={60} value={observeMinutes} onChange={(e) => setObserveMinutes(Number(e.target.value))} className={`mt-1 block w-full ${input}`} /></label>
        </>}
      </div>
      {!result && <p className="mt-2 text-[11px] text-zinc-500">Enter the Deployment and container names to get the workflow.</p>}
      {result && !result.ok && <p role="alert" className="mt-2 text-amber-300">{result.error}</p>}
      {result?.ok && (
        <div className="mt-2">
          <p className="text-zinc-300">Workflow file: <span className="font-mono">.github/workflows/{result.filename}</span></p>
          <p className="text-[11px] text-zinc-500">Commit it to the repository, add a KUBE_CONFIG repository secret, then use it as this environment&apos;s workflow target. Deploys still pass every gate first.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => void copy(result.yaml)} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6">Copy workflow</button>
            {onUseWorkflow && <button type="button" onClick={() => onUseWorkflow(result.filename)} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6">Use as workflow file</button>}
          </div>
          {copied && <p role="status" className="mt-1 text-[11px] text-zinc-400">{copied}</p>}
          <pre className="mt-2 max-h-56 overflow-auto rounded-md border border-white/8 bg-black/30 p-2 text-[11px] text-zinc-300"><code>{result.yaml}</code></pre>
        </div>
      )}
    </details>
  );
}
