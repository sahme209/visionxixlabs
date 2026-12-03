/**
 * Tenant and ring rollout, started from the Deployments tab. Check rollout reads where the release is
 * ring by ring, then runs the same readiness check a single deploy runs for every environment of the
 * next ring, so a ring is only offered when its environments would actually be accepted (DP08).
 * Environments whose branch policy only accepts promotions are promoted from the source environment's
 * successful deployment of the same commit, which the server finds (DP08c).
 */
import { useEffect, useState } from "react";
import { announceDeploymentStarted } from "../../lib/deploymentEvents";
import { desktopClient, type FanOutStatusDto } from "../../lib/desktopClient";
import { humanError } from "../../lib/errorMessages";
import { planFanOut } from "../../../../lib/releaseops/environmentTags";
import { DeployGroup, deployRefusalMessage, type EnvironmentListItem } from "./deployShared";

/** Why a ring environment is waiting, when the service gave a reason code but no detail. */
const WAITING_FOR: Record<string, string> = {
  no_previous_ring_environment: "Waiting: the ring before this one has no environments.",
  previous_ring_not_deployed: "Waiting for the previous ring to run this commit.",
  previous_ring_failed: "Stopped: an environment in the previous ring failed this commit.",
  previous_ring_rolled_back: "Stopped: an environment in the previous ring was rolled back from this commit.",
  ring_batch_full: "Waiting for a free slot in this ring's batch.",
  outside_change_window: "Waiting for this environment's change window to open.",
  deployment_freeze_active: "Waiting: this environment is in a deployment freeze.",
  promotion_source_missing: "Waiting: deploy this commit to the environment it is promoted from first.",
};
const STATE: Record<string, string> = { deployed: "deployed", rolled_back: "rolled back", failed: "failed", running: "running", ready: "ready", waiting: "waiting" };

type RingEnvironment = FanOutStatusDto["rings"][number]["environments"][number];
/** Per environment of the next ring: the readiness check's verdict. */
type Readiness = { ok: true } | { ok: false; message: string };

export function FanOutPanel({ environments, onDeployed, blockedReason }: { environments: EnvironmentListItem[]; onDeployed?: () => void; /** Set when the signed-in role can't deploy: the ring deploy stays disabled with this reason. */ blockedReason?: string }) {
  const [selector, setSelector] = useState("tenant:*");
  const [repository, setRepository] = useState("");
  const [ref, setRef] = useState("");
  const [refKind, setRefKind] = useState<"tag" | "branch">("tag");
  const [rollout, setRollout] = useState<FanOutStatusDto | null>(null);
  const [rolloutError, setRolloutError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [readiness, setReadiness] = useState<Record<string, Readiness>>({});
  const [deploying, setDeploying] = useState(false);
  const [ringResults, setRingResults] = useState<Array<{ name: string; ok: boolean; message: string }>>([]);
  // Archived tenants take no new deployments, so they never appear in a rollout plan.
  const plan = planFanOut(environments.filter((e) => !e.archivedTenant).map((e) => ({ id: e.id, name: e.name, tier: e.tier, tags: e.tags ?? [] })), selector);
  const canCheck = plan.ok && /^[\w.-]+\/[\w.-]+$/.test(repository.trim()) && ref.trim().length > 0;
  const tagged = environments.some((e) => e.tags?.some((t) => /^(tenant|ring|region|batch):/.test(t)));

  const nextRingEnvironments = (status: FanOutStatusDto | null): RingEnvironment[] => {
    if (!status || status.nextRing === "none") return [];
    return status.rings.find((r) => r.ring === status.nextRing)?.environments.filter((e) => e.state === "ready") ?? [];
  };

  /** One environment's readiness, exactly as a single deploy checks it (policy, checks, approvals, promotion). */
  async function checkOne(env: RingEnvironment): Promise<Readiness> {
    const r = await desktopClient.preflightAwsDeploy({ repositoryFullName: repository.trim(), environmentId: env.id, sourceRef: ref.trim(), sourceKind: refKind, ...(env.promotion?.executionId ? { promotedFromExecutionId: env.promotion.executionId } : {}) }).catch(() => ({ ok: false as const, error: "unavailable" }));
    if (!r.ok) return { ok: false, message: deployRefusalMessage(r.error, environments.find((e) => e.id === env.id)?.changeWindowRule ?? null) };
    const blocker = r.data.blockers?.[0];
    if (blocker) return { ok: false, message: blocker.message ?? humanError(blocker.error, "Blocked by a workspace rule.") };
    return { ok: true };
  }

  async function check() {
    // Each check replaces the last one's per-environment messages (they described an older state).
    setChecking(true); setRolloutError(null); setRingResults([]); setReadiness({});
    try {
      const r = await desktopClient.fanOutStatus({ selector, repositoryFullName: repository.trim(), ref: ref.trim(), refKind });
      if (!r.ok) { setRollout(null); setRolloutError(humanError(r.error, "The rollout couldn't be read. Check the repository and version.")); return; }
      setRollout(r.data);
      const next = nextRingEnvironments(r.data).slice(0, 25);
      const verdicts: Record<string, Readiness> = {};
      for (const env of next) verdicts[env.id] = await checkOne(env);
      setReadiness(verdicts);
    } finally { setChecking(false); }
  }
  // While rings are running, ask GitHub about each running deployment and re-read the rollout, so
  // finished rings don't keep showing "running" until someone presses Check.
  const runningIds = rollout?.rings.flatMap((r) => r.environments.filter((e) => e.state === "running" && e.executionId).map((e) => e.executionId!)) ?? [];
  const runningKey = runningIds.join(",");
  useEffect(() => {
    if (!runningKey) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void Promise.allSettled(runningKey.split(",").map((id) => desktopClient.observeDeploymentExecution(id))).then(() => { if (!cancelled) void check(); });
    }, 10_000);
    return () => { cancelled = true; window.clearInterval(timer); };
    // check() reads the current selector, repository and version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningKey]);

  const deployable = nextRingEnvironments(rollout).filter((e) => readiness[e.id]?.ok === true);
  /** Deploy every environment of the next ring that passed its readiness check. Each is its own deployment with all of its gates. */
  async function deployNextRing() {
    if (!rollout || deployable.length === 0) return;
    setDeploying(true); setRingResults([]);
    const results: Array<{ name: string; ok: boolean; message: string }> = [];
    for (const env of deployable) {
      const r = await desktopClient.triggerAwsDeploy({ repositoryFullName: repository.trim(), environmentId: env.id, sourceRef: ref.trim(), sourceKind: refKind, ...(env.promotion?.executionId ? { promotedFromExecutionId: env.promotion.executionId } : {}), idempotencyKey: `fanout-${rollout.commit.slice(0, 12)}-${env.id}` });
      results.push({ name: env.name, ok: r.ok, message: r.ok ? (env.promotion ? `Started, promoted from ${env.promotion.fromEnvironmentName}.` : "Started.") : deployRefusalMessage(r.error, environments.find((e) => e.id === env.id)?.changeWindowRule ?? null) });
      setRingResults([...results]);
    }
    setDeploying(false);
    onDeployed?.();
    if (results.some((x) => x.ok)) announceDeploymentStarted();
    const failures = results.filter((x) => !x.ok);
    await check();
    // Keep the refusals of this ring deploy visible after the refreshed check.
    if (failures.length) setRingResults(results);
  }

  const envLabel = (e: RingEnvironment) => {
    const verdict = readiness[e.id];
    if (e.state === "ready" && verdict && !verdict.ok) return `${e.name} (blocked, see below)`;
    if (e.state === "ready" && verdict?.ok && e.promotion) return `${e.name} (ready, promotes from ${e.promotion.fromEnvironmentName})`;
    return `${e.name} (${STATE[e.state]})`;
  };
  const blocked = nextRingEnvironments(rollout).filter((e) => readiness[e.id] && !readiness[e.id]!.ok);
  const ringName = rollout && rollout.nextRing !== "none" ? (rollout.nextRing === null ? "untagged environments" : `ring ${rollout.nextRing}`) : "";
  return (
    <DeployGroup label="Tenant and ring rollout" id="deploy-rollout" collapsible hint="Roll one release across tagged environments, ring by ring">
      <div className="px-4 py-3 text-[12px]">
        {!tagged && <p className="mb-2 text-zinc-500">Tag environments with tenant:, ring:, region: or batch: in Settings → Environments to roll a release out across them ring by ring.</p>}
        <label className="block text-zinc-400">Tag selector (all terms must match; key:* matches any value)
          <input data-help-id="deployments.rollout.selector" value={selector} onChange={(e) => setSelector(e.target.value)} spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
        </label>
        <div aria-live="polite" className="mt-3">
          {!plan.ok ? <p className="text-amber-300">Use key:value terms, for example tenant:* region:eu.</p>
            : plan.plan.matched === 0 ? <p className="text-zinc-400">No environments match.</p>
            : !rollout ? <ol className="space-y-1.5">{plan.plan.rings.map((r) => <li key={String(r.ring)}><span className="text-zinc-400">{r.ring === null ? "No ring (last)" : `Ring ${r.ring}`}:</span> <span className="text-zinc-200">{r.environments.map((e) => e.name).join(", ")}</span></li>)}</ol>
            : <ol className="space-y-2">{rollout.rings.map((r) => (
                <li key={String(r.ring)}>
                  <span className="text-zinc-400">{r.ring === null ? "No ring" : `Ring ${r.ring}`} · {r.state.replace("_", " ")}:</span>{" "}
                  <span className="text-zinc-200">{r.environments.map(envLabel).join(", ")}</span>
                  {r.environments.filter((e) => e.state === "waiting" && (e.detail || e.waitingFor)).slice(0, 3).map((e) => <span key={e.id} className="block text-[11px] text-zinc-500">{e.name}: {e.detail ?? WAITING_FOR[e.waitingFor ?? ""] ?? "Waiting for an earlier gate."}</span>)}
                </li>))}</ol>}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <input aria-label="Repository for the rollout" value={repository} onChange={(e) => setRepository(e.target.value)} placeholder="owner/repository" spellCheck={false} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
          <input aria-label="Tag or branch to roll out" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="v1.4.0" spellCheck={false} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
          <select aria-label="Tag or branch" value={refKind} onChange={(e) => setRefKind(e.target.value as "tag" | "branch")} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-[12px] text-zinc-200"><option value="tag">Tag (recommended)</option><option value="branch">Branch</option></select>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" disabled={!canCheck || checking || deploying} onClick={() => void check()} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6 disabled:opacity-50">{checking ? "Checking…" : "Check rollout"}</button>
          {rollout && deployable.length > 0 && <button type="button" disabled={deploying || checking || Boolean(blockedReason)} aria-describedby={blockedReason ? "fan-out-blocked" : undefined} onClick={() => void deployNextRing()} className="rounded-md bg-zinc-100 px-2.5 py-1 text-[11px] font-medium text-zinc-950 disabled:opacity-50">{deploying ? "Deploying…" : `${ringResults.some((x) => !x.ok) ? "Try again: " : ""}Deploy ${ringName}${blocked.length ? ` (${deployable.length} ready)` : ""}`}</button>}
          {blockedReason && <span id="fan-out-blocked" role="note" className="text-[11px] text-zinc-400">{blockedReason}</span>}
          {rollout?.complete && <span className="text-[11px] text-zinc-300">Every environment has {rollout.commit.slice(0, 12)}.</span>}
        </div>
        {rolloutError && <p className="mt-2 text-amber-300">{rolloutError}</p>}
        {blocked.length > 0 && <ul aria-label="Why these environments can't deploy yet" className="mt-2 space-y-0.5 text-amber-300">{blocked.map((e) => <li key={e.id}>{e.name}: {(readiness[e.id] as { message: string }).message}</li>)}</ul>}
        {ringResults.length > 0 && <ul className="mt-2 space-y-0.5">{ringResults.map((r) => <li key={r.name} className={r.ok ? "text-zinc-300" : "text-amber-300"}>{r.name}: {r.message}</li>)}</ul>}
        <details className="mt-3 text-[11px] text-zinc-500"><summary className="cursor-pointer text-zinc-400">How rings work</summary><p className="mt-1">Each environment deploys on its own, with its own policy, checks, change tickets and approvals; Check rollout runs that same readiness check for the next ring. A ring above 0 waits for the previous ring (add rollout:all to wait for all of it), the rollout halts if the previous ring failed the commit, and batch:K limits how many environments in a ring deploy at once. Environments that only accept promotions are promoted from their source environment's successful deployment of the same commit. Use a tag so every ring gets the same commit.</p></details>
      </div>
    </DeployGroup>);
}
