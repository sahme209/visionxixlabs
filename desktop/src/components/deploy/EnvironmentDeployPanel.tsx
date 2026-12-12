/**
 * Start a deployment to one environment from the Deployments tab: readiness check, then dispatch,
 * request approval, or an audited emergency production bypass, with promotion from an earlier
 * deployment and rollback to the last good version. Configuration (targets, policies, approvals,
 * change windows) stays in Settings → Environments; this only starts deployments. Every gate is
 * enforced by the server.
 */
import { Notice } from "../Notice";
import { useEffect, useRef, useState } from "react";
import { Rocket } from "lucide-react";
import { announceDeploymentStarted } from "../../lib/deploymentEvents";
import { open } from "@tauri-apps/plugin-shell";
import { desktopClient, type DeploymentExecution, type GuardReportView, type GuardRuleStatus, type VerifiedDesktopIdentity } from "../../lib/desktopClient";
import { humanError } from "../../lib/errorMessages";
import { deploymentObservationState } from "../../lib/deploymentObservationState";
import { findRollbackTarget, rollbackCommitMatches, type RollbackTarget } from "../../../../lib/releaseops/rollbackTarget";
import { isScheduledDeployDue, nextOpeningAfterRefusal } from "../../../../lib/releaseops/scheduledDeploy";
import { ReleaseHealthPanel } from "../ReleaseHealthPanel";
import { DeployFix, RegisterRepositoryInline, deployFixFor } from "./DeployFixes";
import { DeploymentWorkflowEvidence } from "../DeploymentWorkflowEvidence";
import { RollbackControl, RunControl } from "./RunControls";
import { viewerRestriction } from "../../lib/viewerAccess";
import { BYPASS_REASON_MIN_LENGTH, BlockingChecksNote, DatabaseChangesNote, SbomChangeNote, authorityFor, deployRefusalMessage, windowStatusText, type EnvironmentListItem } from "./deployShared";

type Readiness = Extract<Awaited<ReturnType<typeof desktopClient.preflightAwsDeploy>>, { ok: true }>["data"];
const APPROVAL_REASON_MIN_LENGTH = 10;

/** What you picked per environment, for this app session, so switching environments doesn't reset it. */
const deployFormMemory = new Map<string, { repo: string; sourceRef: string; sourceKind: "branch" | "tag"; promotedFrom: string }>();

/** Roll back to the last good version: fills the form with it; dispatch still goes through every gate. */
export function RollbackCard({ target, resolvedCommit, active, onPrepare, onRolledBack }: { target: RollbackTarget; resolvedCommit: string | null; active: boolean; onPrepare: (ref: string, kind: "branch" | "tag") => void; onRolledBack?: () => void }) {
  const [exact, setExact] = useState<{ kind: "idle" | "confirm" | "running" } | { kind: "done" | "error"; message: string }>({ kind: "idle" });
  const [exactKey] = useState(() => crypto.randomUUID());
  async function rollBackExactly(executionId: string) {
    setExact({ kind: "running" });
    const result = await desktopClient.rollbackDeployment({ executionId, idempotencyKey: exactKey }).catch(() => ({ ok: false as const, error: "unavailable" }));
    if (result.ok) onRolledBack?.();
    setExact(result.ok ? { kind: "done", message: "Rollback started with the same commit and artifact as that deployment. Follow it in this environment's status below and under Workflow execution evidence." } : { kind: "error", message: humanError(result.error, "The rollback couldn't start. Check this environment's status below and try again.") });
  }
  if (target.kind === "none") return target.reason === "no_earlier_success" ? <p className="mt-3 text-[12px] text-zinc-500">No older successful version of this repository is recorded here (only the one deployed now), so there is nothing to roll back to.</p> : null;
  const matches = active ? rollbackCommitMatches(target, resolvedCommit) : null;
  const when = new Date(target.to.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-[12px]">
      <p className="text-zinc-300">Version to roll back to: <span className="font-mono">{target.to.sourceCommitSha!.slice(0, 12)}</span> from {target.to.sourceKind} <span className="font-mono">{target.to.sourceRef}</span>, deployed {when}. It is the last good version before the one deployed now{target.from.sourceCommitSha ? <> (<span className="font-mono">{target.from.sourceCommitSha.slice(0, 7)}</span>)</> : null}.</p>
      <p className="mt-1 text-zinc-500">{target.note} Rolling back is an ordinary deployment: policy, checks, rings, change window and approvals still apply.{target.to.sourceKind === "branch" ? " Prepare rollback fills the form with the branch as it is now; Roll back to this exact commit redeploys the recorded commit and artifact." : ""}</p>
      <button data-help-id="deployments.deploy.rollback-prepare" type="button" onClick={() => onPrepare(target.to.sourceRef!, target.to.sourceKind === "tag" ? "tag" : "branch")} className="btn-secondary btn-sm mt-2">Prepare rollback to this version</button>
      {target.to.sourceKind === "branch" && (exact.kind === "confirm"
        ? <span className="ml-2 inline-flex gap-1.5"><button type="button" onClick={() => void rollBackExactly(target.to.id)} className="btn-secondary btn-sm mt-2">Redeploy {target.to.sourceCommitSha!.slice(0, 7)}</button><button type="button" onClick={() => setExact({ kind: "idle" })} className="mt-2 px-2 py-1 text-[12px] text-zinc-400">Cancel</button></span>
        : <button type="button" disabled={exact.kind === "running"} onClick={() => setExact({ kind: "confirm" })} className="btn-secondary btn-sm ml-2 mt-2">{exact.kind === "running" ? "Rolling back…" : "Roll back to this exact commit"}</button>)}
      {(exact.kind === "done" || exact.kind === "error") && <p role="status" className={`mt-2 ${exact.kind === "error" ? "text-amber-300" : "text-zinc-300"}`}>{exact.message}</p>}
      {active && <p aria-live="polite" className={`mt-2 ${matches === false ? "text-amber-300" : "text-zinc-400"}`}>{matches === null ? "Rollback prepared. Check readiness to confirm the commit before dispatching." : matches ? "Readiness resolved the same commit, so dispatching redeploys the last good version." : `Readiness resolved ${resolvedCommit!.slice(0, 12)}, not the last good commit: the branch has moved. Use a tag for that commit instead.`}</p>}
    </div>);
}

/** The latest deployment recorded for one environment, with Refresh status, Retry/Cancel and exact-commit rollback. */
export function EnvironmentDeployStatus({ environmentId, executions, onChanged, canDeploy = true }: { environmentId: string; executions: DeploymentExecution[]; onChanged: () => void; /** False for a role that can't deploy: retry, cancel and roll back are hidden (the server refuses them too). */ canDeploy?: boolean }) {
  const mine = executions.filter((e) => e.environmentId === environmentId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const [latest, setLatest] = useState<DeploymentExecution | null>(mine[0] ?? null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latestId = mine[0]?.id;
  useEffect(() => { setLatest(mine[0] ?? null); setError(null); }, [latestId, environmentId]); // eslint-disable-line react-hooks/exhaustive-deps
  const observation = latest ? deploymentObservationState(latest) : null;
  useEffect(() => {
    if (!latest || observation?.canPoll !== true) return;
    let cancelled = false;
    const timer = window.setInterval(() => { void desktopClient.observeDeploymentExecution(latest.id).then((r) => { if (!cancelled && r.ok) setLatest(r.data); }); }, 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [latest?.id, observation?.canPoll]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!latest) return <p className="craft-empty-line">No deployment recorded here yet.</p>;
  async function refresh() {
    if (!latest) return;
    setRefreshing(true); setError(null);
    try {
      const r = await desktopClient.observeDeploymentExecution(latest.id);
      if (r.ok) setLatest(r.data); else setError(humanError(r.error, "Status could not be refreshed. The recorded outcome is unchanged."));
    } catch { setError("Status could not be refreshed. The recorded outcome is unchanged."); }
    finally { setRefreshing(false); }
  }
  const target = findRollbackTarget(mine, environmentId, latest.repositoryFullName);
  const rollbackTo = target.kind === "target" ? mine.find((e) => e.id === target.to.id) ?? null : null;
  return (
    <div className="rounded-lg border border-white/[0.07] bg-white/2.5 p-3 text-[12px]" aria-label="Latest deployment here">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-zinc-200">{latest.repositoryFullName}</p>
          {latest.sourceRef && <p className="mt-1 font-mono text-[12px] text-zinc-500">{latest.sourceKind ?? "ref"} {latest.sourceRef}{latest.sourceCommitSha ? ` · ${latest.sourceCommitSha.slice(0, 12)}` : ""}{latest.branchPolicyId ? " · policy enforced" : ""}</p>}
          <p className="mt-1 text-zinc-500">{observation?.label}</p>
          <details className="deploy-run-details mt-1"><summary className="cursor-pointer text-[12px] text-zinc-400">Run details</summary><DeploymentWorkflowEvidence execution={latest} /></details>
          {error && <Notice className="mt-1">{error}</Notice>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <button data-help-id="deployments.deploy.status-refresh" type="button" onClick={() => void refresh()} disabled={refreshing} className="btn-secondary btn-sm">{refreshing ? "Refreshing…" : "Refresh status"}</button>
          {latest.workflowUrl && <button type="button" onClick={() => void open(latest.workflowUrl!)} className="text-[12px] text-zinc-300 hover:text-white">View evidence ↗</button>}
          {canDeploy && <RunControl execution={latest} onDone={onChanged} />}
          {canDeploy && rollbackTo && <RollbackControl execution={rollbackTo} onDone={onChanged} label={`Roll back to this exact commit (${rollbackTo.sourceCommitSha?.slice(0, 7)})`} />}
        </div>
      </div>
    </div>);
}

/**
 * The repository the Deploy form starts on: the one last deployed to this
 * environment, else the one last deployed anywhere, else the first registered.
 * Starting on an alphabetically-first repository made people deploy the wrong one.
 */
export function defaultDeployRepository(registered: string[], executions: Array<{ environmentId: string; repositoryFullName: string; createdAt?: string | null }>, environmentId: string): string {
  const known = new Map(registered.map((name) => [name.toLowerCase(), name]));
  const newestFirst = [...executions].sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  const pick = (list: typeof executions) => list.map((item) => known.get(item.repositoryFullName.toLowerCase())).find(Boolean);
  return pick(newestFirst.filter((item) => item.environmentId === environmentId)) ?? pick(newestFirst) ?? registered[0] ?? "";
}

export function EnvironmentDeployPanel({ environment, environments, identity, executions, onDeployed, linkReleaseRequestId, prefillChangeTicket }: { environment: EnvironmentListItem; environments: EnvironmentListItem[]; identity: VerifiedDesktopIdentity; executions: DeploymentExecution[]; onDeployed: () => void; /** A change request to link, from Deploy in window. Applied once it is among the open requests. */ linkReleaseRequestId?: string; /** A V19 change ticket to deploy under, from Tickets → Change requests. */ prefillChangeTicket?: string }) {
  const deployAuthority = authorityFor(identity);
  const environmentId = environment.id;
  const remembered = deployFormMemory.get(environmentId);
  const [deployRepo, setDeployRepo] = useState(remembered?.repo ?? "");
  const deployOperationRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const [deployRepositories, setDeployRepositories] = useState<Array<{ id: string; displayName: string; provider: string; defaultBranch?: string }>>([]);
  const [repositoriesLoaded, setRepositoriesLoaded] = useState(false);
  const [repositoriesVersion, setRepositoriesVersion] = useState(0);
  const [sourceRef, setSourceRef] = useState(remembered?.sourceRef ?? "main");
  const [sourceKind, setSourceKind] = useState<"branch" | "tag">(remembered?.sourceKind ?? "branch");
  const [pullRequestNumber, setPullRequestNumber] = useState("");
  const [promotedFromExecutionId, setPromotedFromExecutionId] = useState(remembered?.promotedFrom ?? "");
  useEffect(() => { deployFormMemory.set(environmentId, { repo: deployRepo, sourceRef, sourceKind, promotedFrom: promotedFromExecutionId }); }, [environmentId, deployRepo, sourceRef, sourceKind, promotedFromExecutionId]);
  const successfulExecutions = executions.filter((item) => item.environmentId !== environmentId && item.status === "completed" && item.conclusion === "success" && Boolean(item.sourceCommitSha));
  const environmentExecutions = executions.filter((item) => item.environmentId === environmentId);
  const environmentExecutionsRef = useRef(executions);
  environmentExecutionsRef.current = executions;
  /** True once the person picked a repository (or one was remembered), so a later history load never overrides it. */
  const repoChosenRef = useRef(Boolean(remembered?.repo));
  const [emergencyBypass, setEmergencyBypass] = useState(false);
  const [bypassReason, setBypassReason] = useState("");
  const [stabilityRequired, setStabilityRequired] = useState(false);
  const [stabilityReason, setStabilityReason] = useState("");
  /** The production guard found production unhealthy: only a stated fix (fix forward) or a rollback goes out. */
  const [guardFixRequired, setGuardFixRequired] = useState(false);
  const [guardFixReason, setGuardFixReason] = useState("");
  const [changeTicket, setChangeTicket] = useState(prefillChangeTicket ?? "");
  const [ticketRequired, setTicketRequired] = useState<string | null>(prefillChangeTicket ? "v19" : null);
  /** The release request (Deployments) this deploy carries out, if any; recorded on the deployment. */
  const [releaseRequestId, setReleaseRequestId] = useState("");
  const [openReleaseRequests, setOpenReleaseRequests] = useState<Array<{ id: string; title: string }> | "unavailable">([]);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.deploymentRequests()).then((r) => {
      if (!live) return;
      setOpenReleaseRequests(r.ok ? r.data.filter((q) => q.submittedAt && !q.closedAt && q.status !== "draft").map((q) => ({ id: q.id, title: q.title })) : "unavailable");
    }, () => { if (live) setOpenReleaseRequests("unavailable"); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (linkReleaseRequestId && Array.isArray(openReleaseRequests) && openReleaseRequests.some((q) => q.id === linkReleaseRequestId)) { setReleaseRequestId(linkReleaseRequestId); setReadiness(null); }
  }, [linkReleaseRequestId, openReleaseRequests]);
  const [rollbackPrepared, setRollbackPrepared] = useState(false);
  const [checkingReadiness, setCheckingReadiness] = useState(false);
  const [readinessError, setReadinessError] = useState<string | null>(null);
  /** The refusal code behind readinessError, so Deploy can offer the fix in place. */
  const [readinessCode, setReadinessCode] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [deploying, setDeploying] = useState(false);
  /** A deployment held until the change window opens. Lives only while the app is open; every gate is checked again when it is sent. */
  const [scheduledDeploy, setScheduledDeploy] = useState<{ at: string; form: string } | null>(null);
  const [nextWindowOpen, setNextWindowOpen] = useState<string | null>(null);
  const [blockingChecks, setBlockingChecks] = useState<Array<{ key: string; name: string; kind: string; stage: string; enforced: boolean }> | "unavailable" | null>(null);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [approvalNeeded, setApprovalNeeded] = useState(false);
  const [bypassAgreementNeeded, setBypassAgreementNeeded] = useState(false);
  const [bypassNote, setBypassNote] = useState<string | null>(null);
  const [approvalReason, setApprovalReason] = useState("");
  const [approvalNote, setApprovalNote] = useState<string | null>(null);
  const [dispatched, setDispatched] = useState<{ tracked: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.listBlockingDeploymentChecks()).then((r) => { if (live) setBlockingChecks(r.ok ? r.data.checks : "unavailable"); }, () => { if (live) setBlockingChecks("unavailable"); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => desktopClient.listRepositories()).then((repositories) => {
      if (!live || !repositories.ok) return;
      const github = repositories.data.repositories.filter((repository) => repository.provider === "github");
      setDeployRepositories(github);
      setRepositoriesLoaded(true);
      setDeployRepo((current) => current || defaultDeployRepository(github.map((repository) => repository.displayName), environmentExecutionsRef.current, environmentId));
    }, () => undefined);
    return () => { live = false; };
  }, [repositoriesVersion]);
  // Deploy history can arrive after the repository list: move the untouched default to the repository last deployed here.
  useEffect(() => {
    if (repoChosenRef.current || deployRepositories.length === 0) return;
    const better = defaultDeployRepository(deployRepositories.map((repository) => repository.displayName), executions, environmentId);
    if (better) setDeployRepo(better);
  }, [executions, deployRepositories, environmentId]);

  const bypassReasonShort = emergencyBypass && bypassReason.trim().length < BYPASS_REASON_MIN_LENGTH;
  const parsedPr = () => (pullRequestNumber.trim() ? Number(pullRequestNumber) : undefined);
  const common = () => {
    const pr = parsedPr();
    return {
      repositoryFullName: deployRepo, environmentId, sourceRef, sourceKind,
      ...(pr !== undefined ? { pullRequestNumber: pr } : {}),
      ...(promotedFromExecutionId ? { promotedFromExecutionId } : {}),
      ...(changeTicket.trim() ? { changeTicket: changeTicket.trim() } : {}),
      ...(releaseRequestId ? { releaseRequestId } : {}),
    };
  };

  /** Ask a second owner or admin to agree to this emergency bypass (valid for one hour, this commit only). */
  async function requestBypassAgreement() {
    setBypassNote(null);
    const pr = parsedPr();
    const preflight = await desktopClient.preflightAwsDeploy({ repositoryFullName: deployRepo, environmentId, sourceRef, sourceKind, emergencyBypass: true, bypassReason, ...(pr !== undefined ? { pullRequestNumber: pr } : {}), ...(changeTicket.trim() ? { changeTicket: changeTicket.trim() } : {}) });
    if (!preflight.ok) { setBypassNote(humanError(preflight.error, "The commit couldn't be resolved. Check the branch or tag and try again.")); return; }
    const result = await desktopClient.requestDeployApproval({ environmentId, repositoryFullName: deployRepo, commitSha: preflight.data.sourceCommitSha, reason: bypassReason.trim(), kind: "bypass" });
    setBypassNote(result.ok
      ? `Asked for ${preflight.data.sourceCommitSha.slice(0, 12)}. Another owner or admin agrees in the app under Deployments → Approvals (or in the web cockpit); the agreement is good for one emergency deployment of this commit within an hour.`
      : humanError(result.error, "The request couldn't be sent. Try again."));
  }

  /** Ask other owners or admins to approve deploying the commit this ref points to. */
  async function requestApproval() {
    setApprovalNote(null);
    // Check the same deployment the person chose (promotion, PR, ticket); a bare
    // preflight is refused by production policies that only accept promotions.
    const preflight = await desktopClient.preflightAwsDeploy(common());
    if (!preflight.ok) { setApprovalNote(humanError(preflight.error, "The commit to approve couldn't be resolved. Check the branch or tag and try again.")); return; }
    const result = await desktopClient.requestDeployApproval({ environmentId, repositoryFullName: deployRepo, commitSha: preflight.data.sourceCommitSha, reason: approvalReason.trim() });
    setApprovalNote(result.ok
      ? `Approval requested for ${preflight.data.sourceCommitSha.slice(0, 12)}. The environment's approvers (owners and admins, or its approver group) approve it in the app under Deployments → Approvals (or in the web cockpit); it then covers one deployment of this commit for 24 hours. Its progress shows under Your approval requests.`
      : humanError(result.error, "The approval request couldn't be sent. Try again."));
    onDeployed();
  }

  async function triggerDeploy() {
    setDeploying(true); setDeployError(null); setDispatched(null);
    try {
      const pr = parsedPr();
      if (pr !== undefined && (!Number.isInteger(pr) || pr <= 0)) { setDeployError("Pull request number must be a positive whole number."); return; }
      const fingerprint = JSON.stringify({ repositoryFullName: deployRepo, environmentId, sourceRef, sourceKind, pr, promotedFromExecutionId, emergencyBypass, bypassReason, changeTicket: changeTicket.trim(), releaseRequestId });
      if (deployOperationRef.current?.fingerprint !== fingerprint) deployOperationRef.current = { fingerprint, key: crypto.randomUUID() };
      const result = await desktopClient.triggerAwsDeploy({
        ...common(),
        ...(emergencyBypass ? { emergencyBypass: true, bypassReason } : {}),
        ...(stabilityRequired && stabilityReason.trim() ? { stabilityReason: stabilityReason.trim() } : {}),
        ...(guardFixRequired && guardFixReason.trim() ? { guardFixReason: guardFixReason.trim() } : {}),
        idempotencyKey: deployOperationRef.current.key,
      });
      if (!result.ok && result.error.startsWith("change_ticket_")) setTicketRequired((current) => current ?? "a");
      if (!result.ok && result.error === "stability_warning_active") setStabilityRequired(true);
      if (!result.ok && result.error === "guard_fix_reason_required") setGuardFixRequired(true);
      setNextWindowOpen(result.ok ? null : nextOpeningAfterRefusal(result.error, environment.changeWindowRule ?? null, new Date()));
      setApprovalNeeded(!result.ok && result.error === "deploy_approval_required");
      setBypassAgreementNeeded(!result.ok && result.error === "bypass_second_person_required");
      if (!result.ok) { setDeployError(deployRefusalMessage(result.error, environment.changeWindowRule ?? null)); return; }
      deployOperationRef.current = null;
      setDispatched({ tracked: Boolean(result.data.execution) });
      onDeployed();
      announceDeploymentStarted();
    } finally {
      setDeploying(false);
    }
  }

  const deployFormKey = JSON.stringify({ deployRepo, environmentId, sourceRef, sourceKind, pullRequestNumber, promotedFromExecutionId, emergencyBypass });
  useEffect(() => {
    if (!scheduledDeploy) return;
    if (scheduledDeploy.form !== deployFormKey) { setScheduledDeploy(null); setDeployError("The scheduled deployment was cancelled because the deployment details changed."); return; }
    const tick = () => { if (isScheduledDeployDue(scheduledDeploy.at, new Date())) { setScheduledDeploy(null); void triggerDeploy(); } };
    const timer = window.setInterval(tick, 15_000);
    tick();
    return () => window.clearInterval(timer);
    // triggerDeploy reads the current form; the form key above cancels the schedule if it changes.
  }, [scheduledDeploy, deployFormKey]); // eslint-disable-line react-hooks/exhaustive-deps

  async function checkReadiness() {
    // A fresh check replaces the last refusal (for example a certificate that has since been fixed).
    setCheckingReadiness(true); setReadinessError(null); setReadinessCode(null); setReadiness(null); setDeployError(null);
    try {
      const pr = parsedPr();
      if (pr !== undefined && (!Number.isInteger(pr) || pr <= 0)) { setReadinessError("Pull request number must be a positive whole number."); return; }
      const result = await desktopClient.preflightAwsDeploy({ ...common(), ...(emergencyBypass ? { emergencyBypass: true, bypassReason } : {}) });
      if (!result.ok) { setReadinessCode(result.error); setReadinessError(humanError(result.error, "This deployment isn't ready, and V19 couldn't say why. Try again shortly.")); return; }
      setReadiness(result.data);
      if ((result.data.blockers ?? []).some((b) => b.error === "guard_fix_reason_required")) setGuardFixRequired(true);
      // Readiness is the latest word on the bypass agreement: show the request only while it's still missing.
      if (emergencyBypass) setBypassAgreementNeeded((result.data.blockers ?? []).some((b) => b.error === "bypass_second_person_required"));
      setTicketRequired(result.data.changeTicketRequired ?? (prefillChangeTicket ? "v19" : null));
      if (result.data.blockers?.some((b) => b.error === "deploy_approval_required")) setApprovalNeeded(true);
    } finally {
      setCheckingReadiness(false);
    }
  }

  // New era flow: readiness is checked as soon as the form names something to deploy, so the
  // primary Dispatch is ready where the person looks. A check is a read (preflight) and runs once
  // per form state; any edit clears the result and the next pause checks again.
  const autoCheckKey = JSON.stringify({ deployFormKey, bypassReason, releaseRequestId });
  const autoCheckedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!deployAuthority.canDeploy || !deployRepo.includes("/") || !sourceRef.trim() || bypassReasonShort) return;
    if (readiness || checkingReadiness || deploying || autoCheckedRef.current === autoCheckKey) return;
    const timer = window.setTimeout(() => { autoCheckedRef.current = autoCheckKey; void checkReadiness(); }, 700);
    return () => window.clearTimeout(timer);
    // checkReadiness reads the current form; the key above changes with every field it sends.
  }, [autoCheckKey, readiness, checkingReadiness, deploying, deployAuthority.canDeploy, bypassReasonShort]); // eslint-disable-line react-hooks/exhaustive-deps

  const rollbackTarget = deployRepo ? findRollbackTarget(environmentExecutions, environmentId, deployRepo) : null;
  const prepareRollback = (ref: string, kind: "branch" | "tag") => { setSourceRef(ref); setSourceKind(kind); setPullRequestNumber(""); setPromotedFromExecutionId(""); setReadiness(null); setRollbackPrepared(true); };
  const latestHere = environmentExecutions.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const field = "w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25";
  return (
    <div className="space-y-3 px-4 py-3" aria-label={`Deploy to ${environment.name}`}>
      {!deployAuthority.canDeploy && <p id={`deploy-blocked-${environment.id}`} role="note" className="rounded-md border border-white/10 px-3 py-2 text-[12px] text-zinc-300">{viewerRestriction(identity.role, "deploy") ?? "Your role can't start deployments. An owner, admin or someone with deploy rights can."}</p>}
      <details className="text-[12px] text-zinc-500"><summary className="cursor-pointer">V19 checks readiness as you fill this in: every gate is checked before anything runs.</summary><p className="mt-1">It then starts this environment's deploy for the repository: your own workflow if one is set for it, an image target if one is set, otherwise the bundled AWS ECS workflow. The readiness check shows which one will run. Targets, policies and approvals are set in Settings → Environments.</p></details>
      {repositoriesLoaded && deployRepositories.length === 0 && <RegisterRepositoryInline onRegistered={(name) => { repoChosenRef.current = true; setDeployRepo(name); setRepositoriesVersion((n) => n + 1); }} />}
      <div className="grid grid-cols-2 items-end gap-3 xl:grid-cols-[1.4fr_1fr_0.65fr_0.65fr]">
        <label className="block">
          <span className="mb-1 block text-[12px] text-zinc-500">Repository</span>
          <select data-help-id="deployments.deploy.repository" value={deployRepo} onChange={(event) => { repoChosenRef.current = true; setDeployRepo(event.target.value); setReadiness(null); }} className={field}>
            {deployRepositories.length === 0 && <option value="">No repository registered yet</option>}
            {deployRepositories.map((repository) => <option key={repository.id} value={repository.displayName}>{repository.displayName}</option>)}
          </select>
        </label>
        <label className="block"><span className="mb-1 block text-[12px] text-zinc-500">Branch or tag</span>
          <input data-help-id="deployments.deploy.source-ref" value={sourceRef} placeholder="main or v1.2.3" onChange={(event) => { setSourceRef(event.target.value); setReadiness(null); setRollbackPrepared(false); }} className={field} /></label>
        <label className="block">
          <span className="mb-1 block text-[12px] text-zinc-500">Source type</span>
          <select data-help-id="deployments.deploy.source-kind" value={sourceKind} onChange={(event) => { setSourceKind(event.target.value as "branch" | "tag"); setReadiness(null); }} className={field}>
            <option value="branch">Branch</option>
            <option value="tag">Tag</option>
          </select>
        </label>
        <label className="block"><span className="mb-1 block text-[12px] text-zinc-500">PR number (optional)</span>
          <input value={pullRequestNumber} placeholder="found automatically" onChange={(event) => { setPullRequestNumber(event.target.value); setReadiness(null); }} className={field} /></label>
      </div>
      {environment.changeWindowRule != null && <p data-testid="deploy-window-status" className="text-[12px] text-zinc-400">Change window: {windowStatusText(environment.changeWindowRule, new Date())}</p>}
      {environment.tier !== "dev" && (
        <label className="block">
          <span className="mb-1 block text-[12px] text-zinc-500">Promote from an earlier deployment</span>
          <select data-help-id="deployments.deploy.promote-from" value={promotedFromExecutionId} onChange={(event) => { setPromotedFromExecutionId(event.target.value); setReadiness(null); }} className={field}>
            <option value="">Choose a successful deployment…</option>
            {successfulExecutions.map((item) => {
              const sourceEnvironment = environments.find((candidate) => candidate.id === item.environmentId);
              // Two deploys of the same commit look identical otherwise; say when each ran and whether CI reported its build.
              const when = new Date(item.completedAt ?? item.createdAt);
              const whenText = Number.isNaN(when.getTime()) ? "" : ` · ${when.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`;
              const build = item.evidence?.requestedArtifactDigest ? " · build digest recorded" : " · no build digest";
              return <option key={item.id} value={item.id}>{sourceEnvironment?.name ?? "Prior environment"} · {item.repositoryFullName} · {item.sourceCommitSha?.slice(0, 12)}{whenText}{build}</option>;
            })}
          </select>
          <span className="mt-1 block text-[12px] text-zinc-500" title="With a workflow or image target V19 requires the same commit and the same build digest that passed there, so CI must report a build-once digest; the bundled ECS restart workflow can't be promoted this way.">Same commit and build digest that passed there. Not available for the bundled ECS restart workflow.</span>
        </label>
      )}
      {environment.tier === "prod" && identity.capabilities?.includes("deploy:production_bypass") && (
        <div className="rounded-lg border border-white/10 bg-white/4 p-3">
          <label className="flex items-start gap-2 text-xs text-amber-200">
            <input data-help-id="deployments.deploy.emergency-bypass" type="checkbox" checked={emergencyBypass} onChange={(event) => { setEmergencyBypass(event.target.checked); setReadiness(null); }} className="mt-0.5" />
            <span><strong>Emergency production bypass</strong><br /><span className="text-amber-200/70">Skips normal promotion evidence. Admin-only, reason required, and permanently audited.</span></span>
          </label>
          {emergencyBypass && <>
            <textarea data-help-id="deployments.deploy.bypass-reason" aria-label="Emergency bypass reason" value={bypassReason} onChange={(event) => { setBypassReason(event.target.value); setReadiness(null); }} placeholder={`Explain the incident and why the normal release path cannot be used (at least ${BYPASS_REASON_MIN_LENGTH} characters).`} className="mt-3 min-h-20 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-zinc-200 outline-hidden" />
            <p aria-live="polite" className={`mt-1 text-[12px] ${bypassReasonShort ? "text-amber-300" : "text-zinc-500"}`}>{bypassReason.trim().length} of at least {BYPASS_REASON_MIN_LENGTH} characters{bypassReasonShort ? ". Dispatch stays disabled until the reason is long enough." : "."}</p>
          </>}
        </div>
      )}
      {openReleaseRequests === "unavailable"
        ? <p className="text-xs text-zinc-500">Release requests couldn&apos;t be loaded, so this deployment can&apos;t be linked to one right now.</p>
        : openReleaseRequests.length > 0 && <label className="block text-xs text-zinc-400">Release request this deployment carries out (optional)
          <select data-help-id="deployments.deploy.release-request" value={releaseRequestId} onChange={(event) => { setReleaseRequestId(event.target.value); setReadiness(null); }} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-zinc-200 outline-hidden">
            <option value="">None</option>
            {openReleaseRequests.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
          </select>
        </label>}
      {ticketRequired && <label className="block text-xs text-zinc-400">{ticketRequired === "v19" ? "V19 change ticket (for example V19-12)" : ticketRequired === "servicenow" ? "ServiceNow change number (for example CHG0012345)" : ticketRequired === "jira" ? "Jira change ticket (for example OPS-123)" : "Change ticket"}. {ticketRequired === "v19" ? "It must be approved in Tickets → Change requests for this environment, and you can't be one of its approvers." : "It must be approved in your change system for this environment."}
        <input data-help-id="deployments.deploy.change-ticket" value={changeTicket} onChange={(event) => setChangeTicket(event.target.value)} spellCheck={false} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-zinc-200 outline-hidden" />
      </label>}
      {guardFixRequired && <textarea aria-label="What this deploy fixes" value={guardFixReason} onChange={(event) => setGuardFixReason(event.target.value)} placeholder="Production is unhealthy, so only a fix goes out. Say what this deploy fixes (at least 20 characters). It is recorded in the audit log. To undo the last release instead, use Roll back." className="min-h-16 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-zinc-200 outline-hidden" />}
      {stabilityRequired && <textarea aria-label="Reason to deploy during the stability warning" value={stabilityReason} onChange={(event) => setStabilityReason(event.target.value)} placeholder="Why this production deployment should go out now (at least 10 characters). It is recorded in the audit log." className="min-h-16 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-zinc-200 outline-hidden" />}
      <div className="flex flex-wrap gap-2">
        <button data-help-id="deployments.deploy.readiness" type="button" aria-describedby={deployAuthority.canDeploy ? undefined : `deploy-blocked-${environment.id}`} onClick={() => void checkReadiness()} disabled={!deployAuthority.canDeploy || checkingReadiness || deploying || !deployRepo || !sourceRef.trim() || bypassReasonShort} className="btn-secondary">
          {checkingReadiness ? "Checking…" : readiness || readinessError ? "Check again" : "Check readiness"}
        </button>
        <button data-help-id="deployments.deploy.dispatch" type="button" aria-describedby={deployAuthority.canDeploy ? undefined : `deploy-blocked-${environment.id}`} onClick={() => void triggerDeploy()} disabled={!deployAuthority.canDeploy || deploying || !deployRepo.includes("/") || !sourceRef.trim() || !readiness || bypassReasonShort} title={readiness ? "Dispatch the policy-checked workflow" : "Check readiness before dispatch"} className="btn-primary">
          <Rocket aria-hidden="true" className="h-3.5 w-3.5" />{deploying ? "Dispatching…" : "Dispatch workflow"}
        </button>
      </div>
      {deployAuthority.canDeploy && deployRepo && rollbackTarget && <RollbackCard target={rollbackTarget} resolvedCommit={readiness?.sourceCommitSha ?? null} active={rollbackPrepared} onPrepare={prepareRollback} onRolledBack={onDeployed} />}
      <BlockingChecksNote checks={blockingChecks} commit={readiness?.sourceCommitSha ?? null} bypass={emergencyBypass} />
      {readiness?.databaseChanges && <DatabaseChangesNote evidence={readiness.databaseChanges} />}
      {readiness?.provenance && <p className="text-[12px] text-zinc-300">Provenance: {readiness.provenance.slsa ? "SLSA build provenance" : "signed attestation"} verified with Sigstore. Built by <span className="font-mono">{readiness.provenance.signer.replace(/^https:\/\/github\.com\//, "")}</span> from <span className="font-mono">{readiness.provenance.sourceRepository.replace(/^https:\/\/github\.com\//, "")}</span> at <span className="font-mono">{readiness.provenance.sourceCommit.slice(0, 7)}</span>.</p>}
      {readiness && !readiness.provenance && readiness.artifactDigest && <p className="text-[12px] text-zinc-500">Provenance: no verified build attestation was reported for this image. To require signed builds, an owner or admin sets <code className="font-mono">signerWorkflow</code> (the workflow that must sign, such as https://github.com/acme/web/.github/workflows/release.yml@refs/heads/main) on the build-once artifact check: web cockpit → Checks → Checks as code → Download checks file, add it to that check&apos;s spec, then Preview and Apply. The check form itself has no signer field.</p>}
      {readiness?.sbomChange && <SbomChangeNote change={readiness.sbomChange} />}
      {readiness?.agentsInChange && readiness.agentsInChange.length > 0 && <p aria-label="AI coding agents in this change" className="text-[12px] text-zinc-300">Written with AI coding agents: <span className="font-medium">{readiness.agentsInChange.join(", ")}</span>. This environment&apos;s deploy rule asks for an approval from someone who didn&apos;t direct or write the change.</p>}
      {readinessError && <Notice>{readinessError}</Notice>}
      {(() => {
        // A refusal Deploy can fix in place: the readiness refusal first, else the first blocker it knows.
        const kind = deployFixFor(readinessCode, environment) ?? (readiness?.blockers ?? []).map((b) => deployFixFor(b.error, environment)).find(Boolean) ?? null;
        if (!kind || !deployRepo) return null;
        const chosen = deployRepositories.find((repository) => repository.displayName === deployRepo);
        return <DeployFix kind={kind} environment={environment} environments={environments} repositoryFullName={deployRepo} repositoryId={chosen?.id ?? null} defaultBranch={chosen?.defaultBranch || "main"} missing={readinessCode === "ecs_workflow_missing" || readinessCode === "workflow_file_missing"} onFixed={() => void checkReadiness()} />;
      })()}
      {readiness?.risk && <p aria-label="Deployment risk" className={`text-[12px] ${readiness.risk.level === "critical" || readiness.risk.level === "high" ? "text-amber-200" : "text-zinc-400"}`}>Risk: <span className="font-medium capitalize">{readiness.risk.level}</span>{readiness.risk.reasons.length > 0 ? ` (${readiness.risk.reasons.join("; ")})` : ""}</p>}
      {readiness?.guard && <GuardRulesNote report={readiness.guard} />}
      {readiness?.blockers && readiness.blockers.length > 0 && (
        <ul aria-label="What still blocks this deployment" className="space-y-1 rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-[12px] text-amber-200">
          {readiness.blockers.map((b) => <li key={b.error}>{b.error === "deploy_approval_required" ? (b.message ?? `Needs ${b.requiredApprovals ?? 1} approval${(b.requiredApprovals ?? 1) === 1 ? "" : "s"} from owners or admins other than you. Request approval below.`) : b.error === "stability_reason_required" ? "Recent releases are failing more than usual; you'll be asked for a reason when you deploy." : b.error === "guard_fix_reason_required" ? "Production is unhealthy. Roll back, or say what this deploy fixes when you dispatch it." : b.message ?? humanError(b.error, "This deployment is blocked by a workspace rule.")}</li>)}
        </ul>
      )}
      {readiness && (
        <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/6 px-3 py-2 text-[12px] text-emerald-200">
          Workflow policy check passed for source <span className="font-mono">{readiness.sourceCommitSha.slice(0, 12)}</span>
          {readiness.governanceMode === "emergency_bypass" ? " · emergency admin bypass will be audited" : readiness.policyId ? " · configured branch policy satisfied" : ` · ${environment.name} target verified`}
          {readiness.deployMode === "workflow" && <> · runs <span className="font-mono">{readiness.workflowFile}</span>{readiness.artifactDigest ? <> with build <span className="font-mono">{readiness.artifactDigest.slice(0, 19)}…</span></> : null}</>}
          {readiness.deployMode === "image" && readiness.artifactDigest && <> · deploys image <span className="font-mono">{readiness.artifactDigest.slice(0, 19)}…</span> built for this commit</>}
          {readiness.pullRequestUrl && <> · <button type="button" onClick={() => void open(readiness.pullRequestUrl!)} className="underline underline-offset-2">verified pull request</button></>}
        </div>
      )}
      {latestHere && <ReleaseHealthPanel key={latestHere.id} defaultRelease={latestHere.sourceRef ?? ""} commit={latestHere.sourceCommitSha} rollback={rollbackTarget?.kind === "target" ? { commit: rollbackTarget.to.sourceCommitSha!, prepare: () => prepareRollback(rollbackTarget.to.sourceRef!, rollbackTarget.to.sourceKind === "tag" ? "tag" : "branch") } : null} />}
      {dispatched && <p role="status" className={`text-[12px] ${dispatched.tracked ? "text-zinc-300" : "text-amber-300"}`}>{dispatched.tracked ? "Dispatched. Follow it in this environment's status below." : "Workflow dispatched, but tracking could not be saved. Open GitHub Actions to verify the outcome."}</p>}
      {deployError && <Notice>{deployError}</Notice>}
      {approvalNeeded && (
        <div className="space-y-2 rounded-md border border-white/10 p-3">
          <label className="block text-[12px] text-zinc-300">Why this deployment is needed (at least {APPROVAL_REASON_MIN_LENGTH} characters)
            <textarea value={approvalReason} onChange={(e) => setApprovalReason(e.target.value)} rows={2} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-[12px] text-zinc-100" />
          </label>
          <button type="button" className="btn-secondary btn-sm" disabled={approvalReason.trim().length < APPROVAL_REASON_MIN_LENGTH} onClick={() => void requestApproval()}>Request approval</button>
          {approvalNote && <p role="status" className="text-[12px] text-zinc-300">{approvalNote}</p>}
        </div>
      )}
      {emergencyBypass && readiness?.bypassAgreed && !bypassAgreementNeeded && (
        <p role="status" className="text-[12px] text-zinc-300">{readiness.bypassAgreed.soleAdmin
          ? "You are the only owner or admin, so this bypass doesn't need a second person. It is still recorded with your reason."
          : `A second owner or admin agreed to this bypass for this commit${readiness.bypassAgreed.expiresAt ? `; the agreement can be used until ${new Date(readiness.bypassAgreed.expiresAt).toLocaleString()}` : ""}. Deploy to use it.`}</p>
      )}
      {bypassAgreementNeeded && (
        <div className="space-y-2 rounded-md border border-white/10 p-3">
          <p className="text-[12px] text-zinc-300">An emergency bypass needs a second owner or admin to agree. Your reason above goes with the request.</p>
          <button type="button" className="btn-secondary btn-sm" disabled={bypassReason.trim().length < BYPASS_REASON_MIN_LENGTH} onClick={() => void requestBypassAgreement()}>Ask a second owner or admin</button>
          {bypassNote && <p role="status" className="text-[12px] text-zinc-300">{bypassNote}</p>}
        </div>
      )}
      {!scheduledDeploy && nextWindowOpen && !deploying && deployAuthority.canDeploy && <button type="button" onClick={() => { setScheduledDeploy({ at: nextWindowOpen, form: deployFormKey }); setDeployError(null); }} className="btn-secondary btn-sm self-start">Deploy when the window opens ({new Date(nextWindowOpen).toUTCString().replace(":00 GMT", " UTC")})</button>}
      {scheduledDeploy && <p role="status" className="text-[12px] text-zinc-300">Scheduled for {new Date(scheduledDeploy.at).toUTCString().replace(":00 GMT", " UTC")}. Keep V19 open and signed in: it sends this deployment then, and every gate (policy, checks, rings, window, approvals) is checked again. <button type="button" onClick={() => setScheduledDeploy(null)} className="underline underline-offset-2">Cancel</button></p>}
    </div>
  );
}

const GUARD_DOT: Record<GuardRuleStatus, string> = { met: "bg-emerald-400", broken: "bg-rose-400", unknown: "bg-zinc-500", not_applicable: "bg-zinc-600" };
const GUARD_TITLE: Record<string, string> = { watched: "Every release is watched", proven_below: "Proven below production first", no_fire: "Never deploy into a fire", someone_on_call: "Someone is on call" };

/** The production guard's four rules for this deploy (environment tagged guard:strict), each with what holds it up. */
function GuardRulesNote({ report }: { report: GuardReportView }) {
  return (
    <div aria-label="Production guard" className="space-y-1 rounded-lg border border-white/10 px-3 py-2 text-[12px]">
      <p className="font-medium text-zinc-200">Production guard{report.verdict === "clear" ? ": every rule holds" : ""}</p>
      <ul className="space-y-1">
        {report.rules.map((r) => (
          <li key={r.rule} className="text-zinc-400">
            <span className="inline-flex items-center gap-2 text-zinc-200"><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${GUARD_DOT[r.status]}`} />{GUARD_TITLE[r.rule] ?? r.rule}</span>
            <span className="block pl-3.5">{r.why}{r.fix ? ` ${r.fix}` : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
