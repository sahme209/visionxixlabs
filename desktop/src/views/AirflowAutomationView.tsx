import { RunGrid, airflowTone } from "../components/RunGrid";
import { airflowUrlProblem, isAirflowDeploymentUrl } from "../lib/airflowConnectionUrl";
import { ProviderLogo } from "../components/CatalogIcon";
import {DesktopDialog} from "../components/DesktopDialog";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CheckCircle2, Clock3, DatabaseZap, Play, RefreshCw, ShieldCheck, Workflow } from "lucide-react";
import { ViewShell } from "../components/Primitives";
import { PageTabs, pageTabId, pageTabPanelId } from "../components/PageTabs";
import { desktopClient, type AirflowAutomation, type AirflowAutomationExecution, type AirflowDag, type AirflowDagRun } from "../lib/desktopClient";

import { AirflowRunTasks } from "../components/AirflowRunTasks";
import { AirflowRestartReviewCard } from "../components/AirflowRestartReviewCard";
import { AirflowDependencyGraph } from "../components/AirflowDependencyGraph";
import { BatchSchedulersPanel } from "../components/BatchSchedulersPanel";

type ReadState = "loading" | "ready" | "unavailable";
type DagRunHistory = { dagId: string } & (
  | { state: "ready"; runs: AirflowDagRun[] }
  | { state: "loading" | "unavailable" }
);
type Tab = "dags" | "schedulers" | "automations" | "approvals" | "connection";
const input = "min-h-10 w-full rounded-lg border border-white/10 bg-white/2.5 px-3 text-sm text-zinc-200 outline-hidden focus:border-white/20";
const button = "rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-200 hover:bg-white/6 disabled:opacity-40";
const recoveryNotices: Record<string, string> = {
  connection_validation_failed: "The Airflow connection could not be validated. Check the endpoint and credentials, then try again.",
  airflow_connection_failed: "The Airflow connection could not be validated. Check the endpoint and credentials, then try again.",
  airflow_deployment_url_invalid: "Use the HTTPS deployment URL, including its deployment ID if present. Leave off /home and /api/v2.",
  credentials_required: "Enter the required Airflow credentials before connecting.",
  airflow_not_connected: "Connect and validate Airflow before starting this action.",
  desktop_session_required: "Your desktop session needs verification. Sign in again before continuing.",
  invalid_automation_configuration: "Review the automation name, DAG, action and UTC schedule before saving.",
  deployment_environment_required: "Choose an available deployment environment before saving.",
  repository_required: "Choose an available repository before saving this action.",
  airflow_connection_changed: "The Airflow connection changed. Refresh and review the current connection before continuing.",
  airflow_source_not_ready: "The source run no longer meets this automation's required state. Review its current history.",
  airflow_dependencies_not_ready: "Required dependency runs are not ready. Review their current states before continuing.",
  airflow_preconditions_unavailable: "The source and dependency checks could not be completed. Refresh before continuing.",
  airflow_human_approval_required: "This action requires an authorized human approval of its recorded destination.",
  airflow_execution_not_actionable: "This recorded action is no longer available to execute. Refresh its history.",
  deployment_quota_exhausted: "The workspace's deployment allowance is exhausted. Review usage and billing in the cockpit.",
  automation_not_found: "This automation is no longer available. Refresh the workspace.",
  automation_has_audit_history_pause_instead: "This automation has recorded audit history. Pause it to retain its evidence.",
  airflow_review_required: "Immutable destination evidence is missing. Reject this action and wait for a new scheduler proposal.",
  airflow_review_storage_unavailable: "Destination review storage is unavailable. Approval is paused; ask a workspace administrator to review the installation proposal.",
  airflow_review_changed: "The displayed destination review changed. Read it again before approving.",
  airflow_restart_review_stale: "The destination or policy changed. Reject this action and wait for a new scheduler proposal.",
  airflow_reservation_release_unconfirmed: "The allowance release could not be confirmed. Automatic replay is paused; review the recorded hold before further action.",
  airflow_execution_state_unconfirmed: "The local action state could not be confirmed. Automatic replay remains paused; refresh and review its history.",
  airflow_provider_outcome_unknown: "The provider may already have accepted this action. Automatic retry is paused; review its recorded outcome first.",
  airflow_automation_disabled: "This automation is paused. It cannot start an action or retry.",
  airflow_approval_authority_required: "An accepted workspace approver is required before this action can run.",
  airflow_approval_authority_unavailable: "Approval permissions could not be confirmed. No action was started.",
};

interface AirflowViewProps {
  onInspect?: (dagId: string, runId?: string) => void;
  active?: boolean;
}

export function AirflowAutomationView({onInspect, active = true}: AirflowViewProps = {}) {
  const revision = useSyncExternalStore(desktopClient.subscribeContext, desktopClient.getContextRevision);
  return <AirflowWorkspaceView key={revision} onInspect={onInspect} active={active} />;
}

function AirflowWorkspaceView({onInspect, active}: AirflowViewProps & {active: boolean}) {
  const [contextRevision] = useState(desktopClient.getContextRevision);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [hasDagCatalog, setHasDagCatalog] = useState(false);
  const [dagState, setDagState] = useState<ReadState>("loading");
  const [automationState, setAutomationState] = useState<ReadState>("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [watchRuns, setWatchRuns] = useState(false);
  const [runReview, setRunReview] = useState<string | null>(null);
  const actionInFlight = useRef(false);
  const [tab, setTab] = useState<Tab>("dags");
  const batchTabsId = useId();
  const [connectionState, setConnectionState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [connection, setConnection] = useState<{ connected: boolean; status: string; baseUrl?: string; version?: string | null; dagCount?: number | null } | null>(null);
  const [dags, setDags] = useState<AirflowDag[]>([]); const [dagId, setDagId] = useState(""); const [runHistory, setRunHistory] = useState<DagRunHistory | null>(null);
  const historyRequest = useRef(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const workspaceRequest = useRef(0);
  const selectedDag = dags.find((dag) => dag.dagId === dagId);
  const selectedDagId = selectedDag?.dagId ?? "";
  const selectedHistory = runHistory?.dagId === selectedDagId ? runHistory : null;
  const historyState = selectedHistory?.state ?? "loading";
  const runs = selectedHistory?.state === "ready" ? selectedHistory.runs : [];
  const [automations, setAutomations] = useState<AirflowAutomation[]>([]); const [executions, setExecutions] = useState<AirflowAutomationExecution[]>([]);
  const [repositories, setRepositories] = useState<Array<{ fullName: string; defaultBranch: string }>>([]);
  const [environments, setEnvironments] = useState<Array<{ id: string; name: string; tier: string }>>([]);
  const [busy, setBusy] = useState(false); const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!mounted.current) return;
    const request = ++workspaceRequest.current;
    const current = () => mounted.current && request === workspaceRequest.current && contextRevision === desktopClient.getContextRevision();
    setRefreshing(true); setDagState("loading"); setAutomationState("loading");
    historyRequest.current++;
    setRunHistory(null);
    setDags([]); setRepositories([]); setEnvironments([]); setRunReview(null);
    // Each read owns its result. GitHub/environment availability must not hide
    // Airflow status or pending approvals, and no failed read grants authority.
    async function read(work: () => Promise<void>) {
      try { await work(); }
      catch { if (current()) setNotice("Some Airflow workspace data could not be loaded. Refresh before acting on missing information."); }
    }
    // Optional destination catalogs must not hold action completion busy.
    void read(async () => {
      const result = await desktopClient.listGithubRepositories();
      if (current() && result.ok) setRepositories(result.data.repositories);
    });
    void read(async () => {
      const result = await desktopClient.listEnvironments();
      if (current() && result.ok) setEnvironments(result.data.environments);
    });
    await Promise.all([
      read(async () => {
        setConnectionState("loading");
        let result;
        try { result = await desktopClient.airflowConnection(); }
        catch { if (current()) { setConnection(null); setConnectionState("unavailable"); } return; }
        if (!current()) return;
        if (!result.ok) { setConnection(null); setConnectionState("unavailable"); return; }
        setConnectionState("ready");
        setConnection(result.data);
        if (!result.data.connected) { setDagState("ready"); return; }
        try {
          const dagResult = await desktopClient.listAirflowDags();
          if (!current()) return;
          setDagState(dagResult.ok ? "ready" : "unavailable");
          if (dagResult.ok) { setHasDagCatalog(true); setDags(dagResult.data.dags); setDagId((selected) => dagResult.data.dags.some(dag => dag.dagId === selected) ? selected : dagResult.data.dags[0]?.dagId || ""); setHistoryRevision(value => value + 1); }
        } catch { if (current()) setDagState("unavailable"); }
      }),
      read(async () => {
        try {
          const result = await desktopClient.listAirflowAutomations();
          if (!current()) return;
          setAutomationState(result.ok ? "ready" : "unavailable");
          if (result.ok) { setAutomations(result.data.automations); setExecutions(result.data.executions); }
          else { setAutomations([]); setExecutions([]); }
        } catch { if (current()) { setAutomationState("unavailable"); setAutomations([]); setExecutions([]); } }
      }),
    ]);
    if (current()) setRefreshing(false);
  }, [contextRevision]);
  useEffect(() => {
    const requestState = workspaceRequest;
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => { window.clearTimeout(timer); requestState.current++; };
  }, [load]);
  const refreshRuns = useCallback(async () => {
    const request = ++historyRequest.current;
    if (!mounted.current || !selectedDagId || contextRevision !== desktopClient.getContextRevision()) return;
    const current = () => mounted.current && request === historyRequest.current && contextRevision === desktopClient.getContextRevision();
    setRunHistory({ dagId: selectedDagId, state: "loading" });
    try {
      const result = await desktopClient.listAirflowDagRuns(selectedDagId);
      if (!current()) return;
      if (result.ok) {
        const runs = result.data.runs;
        const ids = new Set(runs.map(run => run.dagRunId));
        if (ids.size === runs.length && runs.every(run => run.dagId === selectedDagId && run.dagRunId.trim())) {
          setRunHistory({ dagId: selectedDagId, state: "ready", runs });
          return;
        }
      }
      setRunHistory({ dagId: selectedDagId, state: "unavailable" });
    } catch {
      if (current()) setRunHistory({ dagId: selectedDagId, state: "unavailable" });
    }
  }, [selectedDagId, contextRevision]);
  useEffect(() => {
    const requestState = historyRequest;
    void refreshRuns();
    return () => { requestState.current++; };
  }, [refreshRuns, historyRevision]);

  useEffect(() => {
    if (!active || !watchRuns || tab !== "dags" || !selectedDagId || connectionState !== "ready" || !connection?.connected || historyState === "loading") return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refreshRuns(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [active, watchRuns, tab, selectedDagId, connectionState, connection?.connected, historyState, refreshRuns]);

  async function act(work: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    if (!mounted.current || contextRevision !== desktopClient.getContextRevision() || actionInFlight.current) return;
    actionInFlight.current = true;
    setBusy(true); setNotice(null);
    try {
      const result = await work();
      if (!mounted.current || contextRevision !== desktopClient.getContextRevision()) return;
      setNotice(result.ok ? success : recoveryNotices[result.error ?? ""] ?? "The action's outcome could not be confirmed. Refresh and review its history before retrying.");
      // A failed response can mean the external outcome is uncertain. Refresh
      // history on both paths so the operator sees the reconciliation hold.
      await load();
    } catch {
      if (mounted.current && contextRevision === desktopClient.getContextRevision()) { setNotice("The action's outcome could not be confirmed. Refresh and review its history before retrying."); await load(); }
    } finally {
      actionInFlight.current = false;
      if (mounted.current && contextRevision === desktopClient.getContextRevision()) setBusy(false);
    }
  }

  const pendingApprovals = executions.filter((item) => item.status === "pending_approval").length;
  return <ViewShell><div className="mx-auto w-full max-w-6xl pb-14">
    <div className="desktop-view-heading flex items-start justify-between gap-4"><div><h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><ProviderLogo provider="airflow"/>Batches</h1><p className="mt-1.5 max-w-3xl text-sm leading-6 text-zinc-500">Run and follow batch jobs on Airflow and your other schedulers, and manage automations and approvals.</p></div><p className="flex items-center gap-2 text-[12px] text-zinc-400"><ShieldCheck aria-hidden className="h-3.5 w-3.5"/>Review actions before running</p></div>
    <div className="mt-4 flex flex-wrap items-end justify-between gap-3"><PageTabs idPrefix={batchTabsId} label="Batches sections" current={tab} onChange={setTab} className="flex-1" tabs={[
      { id: "dags", label: "Workflows", count: dags.length || undefined, hint: "Airflow DAGs you can run and follow" },
      { id: "schedulers", label: "Schedulers", hint: "Jobs on Control-M, Databricks, Kubernetes CronJobs, Prefect, Dagster and Argo Workflows" },
      { id: "automations", label: "Automations", count: automations.length || undefined, hint: "Rules that start work after a DAG finishes or on a schedule" },
      { id: "approvals", label: "Approvals", count: pendingApprovals || undefined, live: pendingApprovals > 0, countLabel: pendingApprovals ? `${pendingApprovals} waiting for approval` : undefined, hint: "Actions waiting for a person to approve" },
      { id: "connection", label: "Airflow connection", hint: "The Airflow endpoint Batches runs and follows" },
    ]} /><button type="button" aria-label="Refresh Airflow workspace" disabled={busy || refreshing} onClick={() => void load()} className="btn-secondary btn-quiet"><RefreshCw className={`mr-1 inline h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />{refreshing ? "Refreshing…" : "Refresh"}</button></div>
    <div role="tabpanel" id={pageTabPanelId(batchTabsId, tab)} aria-labelledby={pageTabId(batchTabsId, tab)}>
    {dagState === "unavailable" && connection?.connected && <ReadNotice className="mt-4" text="Couldn’t check the DAG catalog. Try again before running or configuring a DAG." busy={refreshing} onRetry={() => void load()} />}
    {automationState === "unavailable" && <ReadNotice className="mt-4" text="Couldn’t check automation history. Try again before reviewing or changing rules and approvals." busy={refreshing} onRetry={() => void load()} />}
    {notice && <div role="status" className="mt-4 rounded-xl border border-white/8 bg-white/3 px-4 py-3 text-xs text-zinc-300">{notice}</div>}
    {connectionState === "loading" && tab !== "schedulers" && <p role="status" className="craft-loading mt-6">Checking Airflow connection…</p>}
    {connectionState === "unavailable" && tab !== "schedulers" && <div role="alert" className="read-notice mt-6"><span aria-hidden="true" className="read-notice-dot" /><div className="min-w-0 flex-1"><h2 className="text-[13px] font-medium">Airflow connection status unavailable</h2><p className="mt-1 text-xs text-zinc-400">The service could not confirm this workspace connection. Existing connections are not removed. Refresh before configuring or running work.</p></div><button type="button" disabled={refreshing} onClick={() => void load()} className="read-notice-retry">Retry connection status</button></div>}
    {connectionState === "ready" && !connection?.connected && tab !== "connection" && tab !== "schedulers" && <div className="mt-8 rounded-2xl border border-white/10 bg-white/4 p-6"><h2 className="text-sm font-medium">Connect Airflow first</h2><p className="mt-2 text-xs leading-5 text-zinc-500">An owner or admin connects one HTTPS Airflow 3 endpoint. Credentials stay encrypted on the V19 service. Using Control-M, Databricks, Kubernetes CronJobs, Prefect, Dagster or Argo Workflows instead? Open the Schedulers tab.</p><button onClick={() => setTab("connection")} className="btn-primary mt-4">Open connection setup</button></div>}
    {tab === "connection" && connectionState !== "unavailable" && connection !== null && <ConnectionPanel connection={connection} busy={busy} onRun={act} />}
    {tab === "connection" && <p className="mt-6 text-xs text-zinc-500">Control-M, Databricks Jobs, Kubernetes CronJobs, Prefect, Dagster and Argo Workflows connect in Apps &amp; Skills → Batch schedulers, and their jobs appear under Schedulers.</p>}
    {tab === "schedulers" && <BatchSchedulersPanel active={active} />}
    {tab === "dags" && connectionState === "ready" && connection?.connected && <section className="mt-8 grid gap-4 lg:grid-cols-[340px_1fr]"><div className="rounded-2xl border border-white/[0.07] bg-white/[0.018] p-4"><div className="flex items-center gap-2 text-sm"><Workflow className="h-4 w-4"/>DAG</div><select className={`${input} mt-4`} value={selectedDagId} onChange={(event) => setDagId(event.target.value)}><option value="" disabled>Select an available DAG</option>{dags.map((dag) => <option key={dag.dagId} value={dag.dagId}>{dag.displayName}{dag.paused ? " · paused" : ""}</option>)}</select><p className="mt-3 text-xs leading-5 text-zinc-500">{dags.find((dag) => dag.dagId === dagId)?.description ?? "No DAG description provided."}</p><button disabled={busy || !selectedDag || selectedDag.paused} onClick={() => selectedDag && !selectedDag.paused && setRunReview(selectedDag.dagId)} className="btn-primary mt-4 w-full"><Play className="mr-2 inline h-3.5 w-3.5"/>Run now</button>{onInspect && <button type="button" disabled={!selectedDag || dagState !== "ready"} onClick={() => selectedDag && onInspect(selectedDag.dagId)} className={`${button} mt-2 w-full`}>Investigate with Agent</button>}</div><RunHistory key={selectedDagId} watchRuns={watchRuns} onWatchChange={setWatchRuns} runs={runs} onInspect={onInspect ? runId => onInspect(selectedDagId, runId) : undefined} state={selectedDagId ? historyState : dagState} hasSelection={Boolean(selectedDagId)} onRefresh={() => void refreshRuns()}/></section>}
    {hasDagCatalog && <div hidden={tab !== "automations"} style={{display:tab === "automations" ? "block" : "none"}}><AutomationPanel active={active && tab === "automations"} verified={connectionState === "ready" && Boolean(connection?.connected) && dagState === "ready" && automationState === "ready"} dags={dags} repositories={repositories} environments={environments} automations={automations} busy={busy} onRun={act} /></div>}
    {tab === "approvals" && automationState === "loading" && <p role="status" className="craft-loading mt-6">Loading automation history…</p>}
    {tab === "approvals" && automationState === "ready" && <ExecutionPanel executions={executions} automations={automations} busy={busy} onRun={act} />}
    {runReview && <DesktopDialog label="Run Airflow DAG" busy={busy} onClose={() => setRunReview(null)}><h2 className="text-sm font-semibold">Run this DAG?</h2><p className="mt-3 break-all text-xs text-zinc-300">{runReview}</p><p className="mt-2 text-xs leading-5 text-zinc-500">Starts one real run at the connected Airflow endpoint using the DAG’s default configuration. Its tasks may change external systems. V19’s service verifies execution permission.</p><div className="mt-4 flex justify-end gap-2"><button type="button" className={button} onClick={() => setRunReview(null)}>Cancel</button><button type="button" className="btn-primary" disabled={busy || dagState !== "ready" || selectedDag?.dagId !== runReview || selectedDag.paused} onClick={() => { const reviewed=runReview; setRunReview(null); if (dagState === "ready" && selectedDag?.dagId === reviewed && !selectedDag.paused) void act(() => desktopClient.triggerAirflowDag(reviewed), "DAG run queued in Airflow."); }}>Confirm DAG run</button></div></DesktopDialog>}
  </div></div></ViewShell>;
}

/** A read that could not be checked: calm neutral row, small status dot, Try again. */
function ReadNotice({ text, onRetry, busy, className = "" }: { text: string; onRetry?: () => void; busy?: boolean; className?: string }) {
  return <div role="alert" className={`read-notice ${className}`}><span aria-hidden="true" className="read-notice-dot" /><p>{text}</p>{onRetry && <button type="button" disabled={busy} onClick={onRetry} className="read-notice-retry">{busy ? "Checking…" : "Try again"}</button>}</div>;
}

function ConnectionPanel({ connection, busy, onRun }: { connection: { connected: boolean; status: string; baseUrl?: string; version?: string | null; dagCount?: number | null } | null; busy: boolean; onRun: (work: () => Promise<{ ok: boolean; error?: string }>, success: string) => Promise<void> }) {
  const [baseUrl, setBaseUrl] = useState(connection?.baseUrl ?? ""); const [authMode, setAuthMode] = useState<"username_password" | "token">("username_password"); const [username, setUsername] = useState(""); const [password, setPassword] = useState(""); const [token, setToken] = useState("");
  const urlProblem = airflowUrlProblem(baseUrl);
  const canConnect = isAirflowDeploymentUrl(baseUrl) && (authMode === "username_password" ? Boolean(username.trim() && password) : Boolean(token.trim()));
  return <section className="mt-8 rounded-2xl border border-white/[0.07] bg-white/[0.018] p-6"><div className="flex items-center gap-3"><DatabaseZap className="h-5 w-5 text-zinc-200"/><div><h2 className="text-base font-medium">Secure Airflow connection</h2><p className="mt-1 text-xs text-zinc-500">Airflow 3 REST API v2 · HTTPS only · private-address and redirect protection</p></div></div>{connection?.connected && <div className="mt-4 rounded-xl border border-emerald-400/15 bg-emerald-400/4 p-4 text-xs text-zinc-300"><CheckCircle2 className="mr-2 inline h-4 w-4 text-emerald-300"/>{connection.baseUrl} · Airflow {connection.version ?? "3.x"} · {connection.dagCount ?? 0} DAGs</div>}<div className="mt-4 grid gap-4 sm:grid-cols-2"><div className="sm:col-span-2"><label className="block text-xs text-zinc-500">Airflow HTTPS deployment URL<input className={`${input} mt-2`} value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://airflow.example.com" aria-invalid={urlProblem ? true : undefined} aria-describedby={urlProblem ? "airflow-url-problem" : undefined} /></label>{urlProblem && <p id="airflow-url-problem" role="status" className="mt-1.5 text-xs text-amber-200">{urlProblem}</p>}</div><label className="text-xs text-zinc-500">Authentication<select className={`${input} mt-2`} value={authMode} onChange={(event) => setAuthMode(event.target.value as typeof authMode)}><option value="username_password">Airflow username and password</option><option value="token">Deployment bearer token</option></select></label>{authMode === "username_password" ? <><label className="text-xs text-zinc-500">Username<input className={`${input} mt-2`} value={username} onChange={(event) => setUsername(event.target.value)} /></label><label className="text-xs text-zinc-500 sm:col-span-2">Password<input type="password" className={`${input} mt-2`} value={password} onChange={(event) => setPassword(event.target.value)} /></label></> : <label className="text-xs text-zinc-500">Bearer token<input type="password" className={`${input} mt-2`} value={token} onChange={(event) => setToken(event.target.value)} /></label>}</div><div className="mt-4 flex gap-2"><button disabled={busy || !canConnect} onClick={() => canConnect && void onRun(async () => {
      const result = await desktopClient.saveAirflowConnection({ baseUrl, authMode, username, password, token });
      if (result.ok) {
        setPassword((current) => current === password ? "" : current);
        setToken((current) => current === token ? "" : current);
      }
      return result;
    }, "Airflow connection validated and saved." )} className="btn-primary">{busy ? "Validating…" : "Validate & connect"}</button>{connection?.connected && <button disabled={busy} onClick={() => void onRun(() => desktopClient.disconnectAirflow(), "Airflow disconnected; its automations are disabled." )} className={button}>Disconnect</button>}</div></section>;
}

function RunHistory({ runs, state, onRefresh, onInspect, watchRuns, onWatchChange, hasSelection }: { runs: AirflowDagRun[]; state: ReadState; hasSelection: boolean; onRefresh: () => void; onInspect?: (runId: string) => void; watchRuns: boolean; onWatchChange: (watch: boolean) => void }) {
  const failedCount = runs.filter(run => run.state === "failed").length;
  const canRefresh = hasSelection && state !== "loading";
  return <div className="min-w-0 rounded-2xl border border-white/[0.07] bg-white/[0.018] p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-medium">Recent runs</h2>
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Auto-refresh runs" aria-pressed={watchRuns} onClick={() => onWatchChange(!watchRuns)}
          className={`${button} ${watchRuns ? "bg-white/10" : ""}`}>{watchRuns ? "Watching · 15s" : "Watch runs"}</button>
        <button type="button" aria-label="Refresh run history" aria-disabled={!canRefresh} onClick={() => { if (canRefresh) onRefresh(); }}
          className={`${button} aria-disabled:opacity-40`}><RefreshCw aria-hidden="true" className="h-3.5 w-3.5"/></button>
      </div>
    </div>
    {hasSelection && state === "ready" && <p role="status" className="mt-3 text-xs text-zinc-400">
      {runs.length} recent {runs.length === 1 ? "run" : "runs"} shown · {failedCount} failed
    </p>}
    {hasSelection && state === "ready" && runs.length > 0 && <RunGrid label="Recent run states, oldest first" items={[...runs].reverse().map(run => ({key: run.dagRunId, label: run.dagRunId, tone: airflowTone(run.state), stateLabel: run.state ? run.state.replaceAll("_", " ") : "no status", onSelect: () => { const row = document.getElementById(`airflow-run-${run.dagId}-${run.dagRunId}`); row?.scrollIntoView?.({block: "center", behavior: "smooth"}); row?.focus({preventScroll: true}); }}))}/>}
    <div className="mt-4 divide-y divide-white/6">
      {state === "loading" ? <p role="status" className="craft-loading py-8">Loading run history…</p>
        : state === "unavailable" ? <ReadNotice className="my-6" text="Couldn’t check run history. Try again to see the latest state from Airflow." onRetry={canRefresh ? onRefresh : undefined} />
        : runs.length ? runs.map(run => <div key={run.dagRunId} id={`airflow-run-${run.dagId}-${run.dagRunId}`} tabIndex={-1} className="flex items-center justify-between gap-4 py-3 outline-hidden focus:bg-white/4">
          <div className="min-w-0">
            <p className="truncate text-xs text-zinc-200">{run.dagRunId}</p>
            <p className="mt-1 text-[12px] text-zinc-400">{run.logicalDate ? new Date(run.logicalDate).toLocaleString() : "No logical date"}</p>
          </div>
          {onInspect && <button type="button" aria-label={`Investigate ${run.dagRunId} with Agent`} onClick={() => onInspect(run.dagRunId)} className={button}>Investigate</button>}
          <AirflowRunTasks key={`${run.dagId}:${run.dagRunId}`} dagId={run.dagId} runId={run.dagRunId}/>
          <span className={`rounded-full border px-2 py-1 text-[12px] ${run.state === "success" ? "border-emerald-400/20 text-emerald-300" : run.state === "failed" ? "border-rose-400/20 text-rose-300" : "border-white/10 text-zinc-400"}`}>{run.state.replaceAll("_", " ")}</span>
        </div>) : <p className="py-8 text-center text-xs text-zinc-400">{hasSelection ? "No runs returned." : "Select a DAG to see recent runs."}</p>}
    </div>
  </div>;
}

function AutomationPanel({ active, verified, dags, repositories, environments, automations, busy, onRun }: { active: boolean; verified: boolean; dags: AirflowDag[]; repositories: Array<{ fullName: string; defaultBranch: string }>; environments: Array<{ id: string; name: string; tier: string }>; automations: AirflowAutomation[]; busy: boolean; onRun: (work: () => Promise<{ ok: boolean; error?: string }>, success: string) => Promise<void> }) {
  const [name, setName] = useState(""); const [dagId, setDagId] = useState(dags[0]?.dagId ?? ""); const [triggerMode, setTriggerMode] = useState("dag_completion"); const [scheduleCron, setScheduleCron] = useState("0 6 * * *"); const [actionType, setActionType] = useState("none"); const [repository, setRepository] = useState(repositories[0]?.fullName ?? ""); const selectedRepo = repositories.find((item) => item.fullName === repository); const [sourceRef, setSourceRef] = useState(selectedRepo?.defaultBranch ?? "main"); const [branchCatalog, setBranchCatalog] = useState<{ repository: string; status: "ready" | "error"; branches: Array<{ name: string; protected: boolean }> } | null>(null); const [environmentId, setEnvironmentId] = useState(environments[0]?.id ?? ""); const [approvalRequired, setApprovalRequired] = useState(true); const [dependencies, setDependencies] = useState<string[]>([]); const [advanced, setAdvanced] = useState(false);
  const [branchRequest, setBranchRequest] = useState(0);
  const repositoryVerified = !!selectedRepo;
  const branches = branchCatalog?.repository === repository ? branchCatalog.branches : [];
  const branchStatus = branchCatalog?.repository === repository ? branchCatalog.status : "loading";
  const sourceVerified = branchStatus === "ready" && branches.some((branch) => branch.name === sourceRef);
  const canCreate = verified && !busy && !!name.trim() && dags.some((dag) => dag.dagId === dagId)
    && dependencies.every((dependency) => dags.some((dag) => dag.dagId === dependency))
    && (actionType === "none" || (repositoryVerified && sourceVerified))
    && (actionType !== "deploy" || environments.some((environment) => environment.id === environmentId));
  const effectiveApproval = actionType === "none" ? approvalRequired : true;
  useEffect(() => {
    let cancelled = false;
    if (!active || !repositoryVerified) return;
    void desktopClient.listGithubBranches(repository).then((result) => {
      if (cancelled) return;
      setBranchCatalog({ repository, status: result.ok ? "ready" : "error", branches: result.ok ? result.data.branches : [] });
    }).catch(() => { if (!cancelled) setBranchCatalog({ repository, status: "error", branches: [] }); });
    return () => { cancelled = true; };
  }, [active, repository, repositoryVerified, branchRequest]);
  return <section className="mt-8 grid gap-4 lg:grid-cols-[1fr_1fr]"><AirflowDependencyGraph automations={automations} /><div className="rounded-2xl border border-white/[0.07] bg-white/[0.018] p-6"><h2 className="text-base font-medium">New automation</h2><p className="mt-1 text-xs text-zinc-500">A guided rule watches a batch and proposes or performs one governed action.</p><fieldset disabled={busy || !verified} className="mt-4 grid gap-4"><legend className="sr-only">Automation configuration</legend><label className="text-xs text-zinc-500">Name<input className={`${input} mt-2`} value={name} onChange={(event) => setName(event.target.value)} placeholder="Promote daily customer import"/></label><label className="text-xs text-zinc-500">When this DAG<select className={`${input} mt-2`} value={dags.some((dag) => dag.dagId === dagId) ? dagId : ""} onChange={(event) => setDagId(event.target.value)}><option value="" disabled>Select a DAG</option>{dags.map((dag) => <option key={dag.dagId} value={dag.dagId}>{dag.displayName}</option>)}</select></label><div className="grid gap-3 sm:grid-cols-2"><button className={`${button} ${triggerMode === "dag_completion" ? "bg-white/9" : ""}`} onClick={() => setTriggerMode("dag_completion")}>Finishes successfully</button><button className={`${button} ${triggerMode === "schedule" ? "bg-white/9" : ""}`} onClick={() => setTriggerMode("schedule")}><Clock3 className="mr-1 inline h-3.5 w-3.5"/>Run on schedule</button></div>{triggerMode === "schedule" && <label className="text-xs text-zinc-500">Schedule<select className={`${input} mt-2`} value={scheduleCron} onChange={(event) => setScheduleCron(event.target.value)}><option value="0 * * * *">Every hour</option><option value="0 6 * * *">Every day at 06:00 UTC</option><option value="0 6 * * 1">Every Monday at 06:00 UTC</option></select></label>}<label className="text-xs text-zinc-500">Then<select className={`${input} mt-2`} value={actionType} onChange={(event) => setActionType(event.target.value)}><option value="none">Record completion and notify configured webhooks</option><option value="open_pull_request">Open a pull request</option><option value="deploy">Restart an environment’s ECS service</option></select></label>{actionType !== "none" && <><label className="text-xs text-zinc-500">Repository<select className={`${input} mt-2`} value={repositoryVerified ? repository : ""} onChange={(event) => { const repo = repositories.find((item) => item.fullName === event.target.value); setRepository(event.target.value); setSourceRef(repo?.defaultBranch ?? "main"); setBranchCatalog(null); }}><option value="">Select a repository</option>{repositories.map((repo) => <option key={repo.fullName} value={repo.fullName}>{repo.fullName}</option>)}</select></label><label className="text-xs text-zinc-500">Source branch<select className={`${input} mt-2`} value={sourceVerified ? sourceRef : ""} onChange={(event) => setSourceRef(event.target.value)}><option value="" disabled>{branchStatus === "loading" ? "Loading verified branches…" : "Select a verified branch"}</option>{branches.map((branch) => <option key={branch.name} value={branch.name}>{branch.name}{branch.protected ? " · protected" : ""}</option>)}</select>{branchStatus === "error" && <span role="status">Source branches could not be verified. <button type="button" className={button} disabled={busy || !repositoryVerified} onClick={() => { setBranchCatalog(null); setBranchRequest((request) => request + 1); }}>Retry source branches</button></span>}</label></>}{actionType === "deploy" && <label className="text-xs text-zinc-500">Target environment<select className={`${input} mt-2`} value={environments.some((environment) => environment.id === environmentId) ? environmentId : ""} onChange={(event) => setEnvironmentId(event.target.value)}><option value="" disabled>Select an environment</option>{environments.map((environment) => <option key={environment.id} value={environment.id}>{environment.name} · {environment.tier}</option>)}</select></label>}<button className="text-left text-xs text-zinc-500 hover:text-zinc-300" onClick={() => setAdvanced(!advanced)}>Advanced dependencies and approval {advanced ? "−" : "+"}</button>{advanced && <div className="rounded-xl border border-white/[0.07] p-4"><p className="text-xs text-zinc-400">Require these DAGs to be successful too</p><div className="mt-3 max-h-32 space-y-2 overflow-auto">{dags.filter((dag) => dag.dagId !== dagId).map((dag) => <label key={dag.dagId} className="flex items-center gap-2 text-xs text-zinc-500"><input type="checkbox" checked={dependencies.includes(dag.dagId)} onChange={(event) => setDependencies((current) => event.target.checked ? [...current, dag.dagId] : current.filter((id) => id !== dag.dagId))}/>{dag.displayName}</label>)}</div><label className="mt-4 flex items-center gap-2 text-xs text-zinc-400"><input type="checkbox" checked={effectiveApproval} disabled={actionType !== "none"} onChange={(event) => setApprovalRequired(event.target.checked)}/>Require human approval {actionType !== "none" ? "(locked for GitHub and cloud changes)" : ""}</label></div>}<button disabled={!canCreate} onClick={() => canCreate && void onRun(() => desktopClient.createAirflowAutomation({ name, dagId, triggerMode, scheduleCron: triggerMode === "schedule" ? scheduleCron : null, requiredDagState: "success", dependencyDagIds: dependencies, actionType, repositoryFullName: actionType === "none" ? null : repository, sourceRef, sourceKind: "branch", pullRequestBase: selectedRepo?.defaultBranch ?? "main", pullRequestTitle: `Automated update after ${dagId}`, environmentId: actionType === "deploy" ? environmentId : null, approvalRequired: effectiveApproval, maxRetries: 3, retryDelaySeconds: 60, notifyOnSuccess: true, notifyOnFailure: true }), "Automation created. It will be evaluated by the secure scheduler." )} className="btn-primary">Create automation</button></fieldset></div>{active && <div className="rounded-2xl border border-white/[0.07] bg-white/[0.018] p-6"><h2 className="text-base font-medium">Active rules</h2><div className="mt-4 space-y-3">{automations.length ? automations.map((automation) => <div key={automation.id} className="rounded-xl border border-white/[0.07] p-4"><div className="flex items-start justify-between gap-4"><div><p className="text-sm text-zinc-200">{automation.name}</p><p className="mt-1 text-xs text-zinc-400">{automation.dagId} → {automation.actionType.replaceAll("_", " ")}</p></div><button disabled={busy || !verified} onClick={() => void onRun(() => desktopClient.setAirflowAutomationEnabled(automation.id, !automation.enabled), `Automation ${automation.enabled ? "paused" : "enabled"}.`)} className={button}>{automation.enabled ? "Pause" : "Enable"}</button></div><p className="mt-3 text-[12px] text-zinc-400">{automation.approvalRequired ? "Approval required" : "Automatic read-only action"}{automation.nextScheduledAt ? ` · next ${new Date(automation.nextScheduledAt).toLocaleString()}` : ""}</p></div>) : <p className="craft-empty-line py-8">No automations yet.</p>}</div></div>}</section>;
}

function ExecutionPanel({ executions, automations, busy, onRun }: { executions: AirflowAutomationExecution[]; automations: AirflowAutomation[]; busy: boolean; onRun: (work: () => Promise<{ ok: boolean; error?: string }>, success: string) => Promise<void> }) { const pending = useMemo(() => executions.filter((item) => item.status === "pending_approval"), [executions]); return <section className="mt-8 rounded-2xl border border-white/[0.07] bg-white/[0.018] p-6"><h2 className="text-base font-medium">Action approvals</h2><p className="mt-1 text-xs text-zinc-500">Review the exact DAG evidence and destination before anything changes GitHub or cloud.</p><div className="mt-4 space-y-3">{pending.length ? pending.map((execution) => <div key={execution.id} className="rounded-xl border border-white/8 p-4"><div className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-sm text-zinc-200">{automations.find((item) => item.id === execution.automationId)?.name ?? "Airflow action"}</p><p className="mt-1 text-xs text-zinc-400">{execution.sourceDagId} · {execution.sourceDagRunId} · {execution.sourceDagState}</p></div>{automations.find((item) => item.id === execution.automationId)?.actionType !== "deploy" && <div className="flex gap-2"><button disabled={busy} onClick={() => void onRun(() => desktopClient.rejectAirflowExecution(execution.id), "Action rejected and recorded." )} className={button}>Reject</button><button disabled={busy} onClick={() => void onRun(() => desktopClient.approveAirflowExecution(execution.id), "Approval processed. Review the recorded outcome." )} className="btn-primary">Approve & run</button></div>}</div>{automations.find((item) => item.id === execution.automationId)?.actionType === "deploy" && <AirflowRestartReviewCard executionId={execution.id} busy={busy} onRun={onRun} />}</div>) : <p className="craft-empty-line py-8">No actions are waiting for approval.</p>}</div>{executions.filter((item) => item.status !== "pending_approval").slice(0, 20).map((execution) => <div key={execution.id} className="mt-2 flex items-center justify-between border-t border-white/5 pt-3 text-xs"><span className="truncate text-zinc-500">{execution.sourceDagId} · {execution.sourceDagRunId}</span><span className="ml-4 text-zinc-400">{execution.status === "needs_reconciliation" ? "Outcome unconfirmed — review before retrying" : execution.status}{execution.attempt ? ` · ${execution.attempt} attempt${execution.attempt === 1 ? "" : "s"}` : ""}</span></div>)}</section>; }
