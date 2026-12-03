/**
 * The Deployments tab's Deploy area: every deployment starts here. Pick an environment, check
 * readiness, then dispatch, request approval or use the audited emergency bypass; follow each
 * environment's latest deployment (refresh, retry, cancel, roll back); roll a release out across
 * tenant rings; and decide or follow deploy approvals. Environments, variables, approvals, change
 * windows and targets are configured in Settings → Environments.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { desktopClient, type DeploymentExecution, type VerifiedDesktopIdentity } from "../../lib/desktopClient";
import { plainError } from "../../lib/errorMessages";
import { viewerRestriction } from "../../lib/viewerAccess";
import { activeFreezeLabel, authorityFor, DeployGroup, type EnvironmentListItem } from "./deployShared";
import { EnvironmentDeployPanel, EnvironmentDeployStatus } from "./EnvironmentDeployPanel";
import { FanOutPanel } from "./FanOutPanel";
import { DeployApprovalsPanel } from "./DeployApprovalsPanel";

export function DeployLauncher({ identity, now: fixedNow, active = true, onOpenEnvironments }: { identity: VerifiedDesktopIdentity; now?: Date; active?: boolean; /** Opens Settings → Environments. */ onOpenEnvironments?: () => void }) {
  const [environments, setEnvironments] = useState<EnvironmentListItem[] | null>(null);
  const [executions, setExecutions] = useState<DeploymentExecution[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>("");
  const [refreshKey, setRefreshKey] = useState(0);
  const load = useCallback(() => {
    void Promise.resolve().then(() => desktopClient.listEnvironments()).then((r) => {
      if (r.ok) { setEnvironments(r.data.environments); setError(null); setSelectedId((current) => current || r.data.environments.find((e) => !(e as EnvironmentListItem).archivedTenant)?.id || ""); }
      else setError(plainError(r.error, "Environments couldn't be loaded. Try again shortly."));
    }, () => setError("Environments couldn't be loaded. Try again shortly."));
    void Promise.resolve().then(() => desktopClient.listDeploymentExecutions()).then((r) => { if (r.ok) setExecutions(r.data.executions); }, () => undefined);
  }, []);
  useEffect(() => { load(); }, [load]);
  // A freeze or rule changed in the CLI or on the web shows up when you come back to the app.
  useEffect(() => { const onFocus = () => load(); window.addEventListener("focus", onFocus); return () => window.removeEventListener("focus", onFocus); }, [load]);
  const changed = () => { load(); setRefreshKey((k) => k + 1); };
  // Home is an overlay, so the Deployments tab stays mounted: reload approvals and status each time it is shown again.
  const wasActive = useRef(active);
  useEffect(() => { if (active && !wasActive.current) { load(); setRefreshKey((k) => k + 1); } wasActive.current = active; }, [active, load]);

  if (identity.kind !== "desktop_session") return null;
  const now = fixedNow ?? new Date();
  const live = (environments ?? []).filter((e) => !e.archivedTenant);
  const selected = live.find((e) => e.id === selectedId) ?? null;
  const canDeploy = authorityFor(identity).canDeploy;
  const blockedReason = canDeploy ? undefined : viewerRestriction(identity.role, "deploy") ?? "Your role can't start deployments. An owner, admin or someone with deploy rights can.";
  return (
    <section aria-label="Deploy" className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-white">Deploy</h2>
        <p className="mt-0.5 text-sm text-zinc-500">Start, follow or roll back a deployment. Environments, approvals and change windows are set in Settings → Environments.</p>
      </div>
      {error && <p role="alert" className="text-[12px] text-rose-300">{error}</p>}
      {/* Decisions waiting on you come first: they block someone else's release. */}
      <DeployApprovalsPanel environments={environments ?? []} refreshKey={refreshKey} />
      <DeployGroup label="Environments">
        {environments === null && !error && <p className="px-4 py-3 text-[12px] text-zinc-500">Loading environments…</p>}
        {environments !== null && live.length === 0 && <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><p className="text-[12px] text-zinc-500">No environments yet. Create development, staging and production first, then deploy here.</p>{onOpenEnvironments && <button type="button" className="btn-secondary" onClick={onOpenEnvironments}>Create environments</button>}</div>}
        {live.length > 0 && (
          <div role="radiogroup" aria-label="Environment to deploy to" className="flex flex-wrap gap-2 px-4 py-3">
            {live.map((e) => {
              const frozen = activeFreezeLabel(e.changeWindowRule ?? null, now);
              return (
                <button key={e.id} type="button" role="radio" aria-checked={e.id === selectedId} onClick={() => setSelectedId(e.id)} className={`rounded-lg border px-3 py-1.5 text-left text-[12px] ${e.id === selectedId ? "border-white/40 bg-white/10 text-white" : "border-white/10 text-zinc-300 hover:bg-white/6"}`}>
                  {e.name} <span className="text-zinc-500">({e.tier})</span>
                  {frozen && <span className="ml-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200">{frozen}</span>}
                </button>);
            })}
          </div>
        )}
      </DeployGroup>
      {selected && (
        <DeployGroup label={`Deploy to ${selected.name}`}>
          <div className="px-4 pt-3"><EnvironmentDeployStatus environmentId={selected.id} executions={executions} onChanged={changed} canDeploy={canDeploy} /></div>
          <EnvironmentDeployPanel key={selected.id} environment={selected} environments={live} identity={identity} executions={executions} onDeployed={changed} />
        </DeployGroup>
      )}
      {live.length > 0 && <FanOutPanel environments={environments ?? []} onDeployed={changed} blockedReason={blockedReason} />}
    </section>
  );
}
