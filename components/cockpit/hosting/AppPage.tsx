"use client";
/**
 * One hosted app: environments as a pipeline (deploy, promote, open), deployment history with live logs and
 * one-click rollback, pull-request previews, live app output, domains with DNS and HTTPS status, variables and
 * secrets, server and app metrics, and settings. Refreshes every 5 seconds while something is in progress.
 */
import { AutoBuildFields, autoBuildPayload, buildSummary } from "@/components/cockpit/hosting/BuildFields";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { canRollBackTo, durationLabel, previousGoodRelease } from "@/lib/hosting/hostingDisplay";
import { LogViewer } from "./LogViewer";
import { CancelDeploy } from "./CancelDeploy";
import { AnalyticsTab, SpeedTab, UploadsPanel, UsageTab, type UploadRow } from "./DataTabs";
import { ActivityTab } from "./ActivityTab";
import { BranchPreviewsPanel } from "./BranchPreviews";
import { ShareLink } from "./ShareLink";
import { RequestLogView } from "./RequestLogView";
import { RuntimeLogView, type RuntimeIssueFilter } from "./RuntimeLogView";
import { ReleaseHealthCard, ReleaseHealthPill, useReleaseHealth } from "./ReleaseHealth";
import { ReleaseChangesCard, RollbackChanges } from "./ReleaseChanges";
import { ErrorIssuesView } from "./ErrorIssuesView";
import { RollbackConfigNote } from "./RollbackConfigNote";
import { restoreSummary } from "@/lib/rollbackConfig/rollbackConfigKernel";
import { api, errorText, Meter, RolloutPill, SERVER_HEALTH, shortSha, Sparkline, StatusDot, StatusPill, timeAgo } from "./hostingUi";
import type { OverviewServer } from "./HostingOverview";
import { Freshness, useLiveRefresh } from "./LiveStatus";
import { AttentionStrip } from "./AttentionStrip";
import { ReleaseTracks } from "./ReleaseTrack";
import { attentionItems } from "@/lib/hosting/hostingAttention";
import { EMPTY_FINDER, filterReleases, finderFacets, finderSummary, FINDER_OUTCOMES, isFiltered, parseFinder, writeFinder, type FinderState } from "@/lib/hosting/hostingDeployFinder";
import { ReleaseAddress, type ReleaseAddressView } from "./ReleaseAddress";
import { BuildStrip, ClearBuildCache } from "./BuildCache";
import { FailureCard } from "./FailureCard";
import type { FailureExplanation, FailureFix } from "@/lib/hosting/hostingFailure";
import { domainNeedsYou, type DomainRecord, type DomainSetup, type DomainStep } from "@/lib/hosting/hostingDomainSetup";
import type { BuildStats } from "@/lib/hosting/hostingBuildCache";
import { copySource, type MatrixCell, type VariableMatrix } from "@/lib/hosting/hostingVariableMatrix";
import { CanaryPanel, GradualRolloutCard, type CanaryView, type GradualRollout } from "./CanaryPanel";
import { WatchForApp } from "@/components/cockpit/watch/WatchForApp";
import { AlertsPanel, LogDrainPanel, RoutingPanel, AppVariablesPanel, AutomationPanel, DiskPanel, PreDeployPanel, PrivateNetworkPanel, WorkerPanel, JobsTab, ObservabilityTab, OpsStrip, ScalingTab, type Ops, type OpsAction, type Range } from "./OpsTabs";

interface Rollout {
  id: string; kind: string; environmentId: string | null; slot: string; status: string; reason: string | null; commitSha: string; branch: string | null; buildMode: string; builtImageId: string | null; image: string;
  pullRequestNumber: number | null; pullRequestTitle: string | null; executionId: string | null; rollback: boolean; promoted: boolean; executionStatus: string | null; executionConclusion: string | null;
  triggeredBy: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null; removedAt: string | null; logsWatched: boolean; url?: string | null; serverName?: string; canary?: CanaryView | null;
  address?: ReleaseAddressView | null;
  buildStats?: BuildStats | null;
  failure?: FailureExplanation | null;
  /** The commit's title and author from GitHub; null when GitHub couldn't be asked. */
  commit?: { title: string; author: string | null } | null;
  /** Branch previews: the branch's own custom domain and its DNS setup. */
  ownDomain?: { domain: string; setup: DomainSetup } | null;
}
interface Domain { domain: string; kind: "default" | "custom"; redirectsTo?: string | null; dns: string; https: { ok: boolean; issuer?: string; validTo?: string; error?: string } | null; setup: DomainSetup | null }
interface Env { targetId: string; environmentId: string; environmentName: string; environmentSlug: string; tier: string; slot: string; maintenance?: boolean; server: { id: string; name: string; health: string; publicIp: string | null } | null; url: string | null; domains: Domain[]; current: Rollout | null; canary?: Rollout | null; gradualRollout?: GradualRollout; latest: Rollout | null; variables: Array<{ key: string; value: string }> }
interface Point { at: string; cpuPercent: number; memoryPercent: number; diskPercent: number }
interface Metrics { serverId: string; serverName: string; points: Point[]; latest: { cpuPercent: number; memoryUsedMb: number; memoryTotalMb: number; diskUsedMb: number; diskTotalMb: number } | null; apps: Array<{ slot: string; points: Array<{ at: string; cpuPercent: number | null; memoryMb: number | null }> }> }
interface App { id: string; name: string; slug: string; repositoryFullName: string; buildMode: string; dockerfilePath: string; imageRepository: string; rootDirectory: string; installCommand: string | null; buildCommand: string | null; startCommand: string | null; port: number; healthPath: string; previewsEnabled: boolean; previewServerId: string | null; secretNames: string[]; createdAt: string }
interface Detail { app: App; environments: Env[]; releases: Rollout[]; previews: Rollout[]; branchPreviews?: Rollout[]; uploads: UploadRow[]; metrics: Metrics[]; availableSecrets: string[]; allEnvironments: Array<{ id: string; name: string; slug: string; tier: string }>; variableMatrix?: VariableMatrix; sharedVariables?: Array<{ key: string; scope: string }>; canEdit: boolean }

const TABS = [["deployments", "Deployments"], ["observability", "Observability"], ["analytics", "Analytics"], ["speed", "Speed"], ["usage", "Usage"], ["activity", "Activity"], ["previews", "Previews"], ["logs", "Logs"], ["domains", "Domains"], ["environment", "Environment"], ["scaling", "Scaling"], ["jobs", "Jobs"], ["metrics", "Server"], ["settings", "Settings"]] as const;
type TabId = (typeof TABS)[number][0];
const IN_PROGRESS = new Set(["pending", "building", "pulling", "starting"]);

type DeployDraft = { environmentId: string; ref: string; promotedFromExecutionId?: string; fromLabel?: string; changeTicket: string; stabilityReason: string;
  /** Set when the production guard held the deploy: its sentence, and whether a fix-forward reason can let it through. */
  guard?: { message: string; fixable: boolean }; guardFixReason?: string };

export function AppPage({ appId, initialTab, initialDeployRef, notice, initialRollout = null }: { appId: string; initialTab: string; initialDeployRef: string; notice: string; initialRollout?: string | null }) {
  const router = useRouter();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>((TABS.find(([id]) => id === initialTab)?.[0]) ?? "deployments");
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "warn" } | null>(notice ? { text: notice, tone: "warn" } : null);
  const [busy, setBusy] = useState(false);
  const [deploy, setDeploy] = useState<DeployDraft | null>(null);
  // The setting a failed deploy's "fix" button points at: Settings opens with that field in view and focused.
  const [focusField, setFocusField] = useState<string | null>(null);
  // The variable a failed deploy says is missing: the Environment tab opens with its row highlighted.
  const [focusVariable, setFocusVariable] = useState<string | null>(null);
  // The issue release health asked to see: the Logs tab opens on its lines.
  const [logsIssue, setLogsIssue] = useState<RuntimeIssueFilter | null>(null);
  // The release a person is about to go back to, confirmed in place (on the environment card or under its row).
  // Where it was asked (the environment card or a row of the list), so only that one place shows the confirmation.
  const [pendingRollback, setPending] = useState<{ release: Rollout; at: "card" | "list" | "health" } | null>(null);
  const [rollbackError, setRollbackError] = useState<string | null>(null);
  const setPendingRollback = useCallback((p: { release: Rollout; at: "card" | "list" | "health" } | null) => { setPending(p); setRollbackError(null); }, []);
  const [selectedRollout, setSelected] = useState<string | null>(initialRollout);
  // The selected deployment is part of the address, so a link (from an alert, a chat, the audit log) opens it.
  const setSelectedRollout = useCallback((id: string | null) => {
    setSelected(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("rollout", id); else url.searchParams.delete("rollout");
    window.history.replaceState(null, "", url.toString());
  }, []);
  const [servers, setServers] = useState<OverviewServer[]>([]);
  const [ops, setOps] = useState<Ops | null>(null);
  const [range, setRange] = useState<Range>("24h");
  const [strip, setStrip] = useState<Ops | null>(null);

  const deployLinkUsed = useRef(false);
  const load = useCallback(async () => {
    const r = await api<Detail>(`/api/control/hosting/apps/${appId}`);
    if (r.ok) { setData(r.data); setError(null); } else setError(r.error);
    // V19 Code's "Deploy" link lands here with ?deploy=<branch>: open the deploy dialog ready for it, once.
    if (r.ok && initialDeployRef && !deployLinkUsed.current && r.data.environments[0]) {
      deployLinkUsed.current = true;
      setDeploy({ environmentId: r.data.environments[0].environmentId, ref: initialDeployRef, changeTicket: "", stabilityReason: "" });
    }
    return r.ok ? r.data : null;
  }, [appId, initialDeployRef]);

  // Every 3 seconds while something builds or starts, otherwise every 15; paused while the tab is hidden.
  const activeRef = useRef(false);
  const live = useLiveRefresh(useCallback(async () => {
    const d = await load();
    activeRef.current = d ? [...d.releases, ...d.previews, ...(d.uploads ?? [])].some((r) => IN_PROGRESS.has(r.status)) || d.releases.some((r) => r.address?.state === "starting") : false;
    return d !== null;
  }, [load]), () => (activeRef.current ? 3000 : 15000));
  useEffect(() => {
    void api<{ servers: OverviewServer[] }>("/api/control/hosting").then((r) => { if (r.ok) setServers(r.data.servers.filter((s) => s.status !== "revoked")); });
  }, []);



  const loadOps = useCallback(async () => {
    const [r, day] = await Promise.all([api<Ops>(`/api/control/hosting/apps/${appId}/ops?range=${range}`), range === "24h" ? Promise.resolve(null) : api<Ops>(`/api/control/hosting/apps/${appId}/ops?range=24h`)]);
    if (r.ok) { setOps(r.data); if (range === "24h") setStrip(r.data); }
    if (day?.ok) setStrip(day.data);
  }, [appId, range]);

  useEffect(() => {
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { await loadOps(); if (!stop) timer = setTimeout(loop, 30_000); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [loadOps]);

  const opsAction: OpsAction = async (payload, done) => {
    setBusy(true); setMessage(null);
    const r = await api<Record<string, unknown>>(`/api/control/hosting/apps/${appId}/ops`, { method: "POST", json: payload });
    setBusy(false);
    if (!r.ok) { setMessage({ text: r.message ?? errorText(r.error), tone: "warn" }); return { ok: false }; }
    // App variables change what each environment gets, so the app's own view is read again too.
    setMessage({ text: done, tone: "ok" }); await Promise.all([loadOps(), load()]); return { ok: true, data: r.data };
  };

  function selectTab(id: TabId) {
    setTab(id);
    const url = new URL(window.location.href); url.searchParams.set("tab", id); url.searchParams.delete("deploy"); url.searchParams.delete("notice");
    if (id !== "logs") setLogsIssue(null);
    window.history.replaceState(null, "", url.toString());
  }

  /** Release health's "Show lines" and "Open Errors": the Logs tab opens on that view. */
  function openLogs(view: "runtime" | "errors") {
    const url = new URL(window.location.href); url.searchParams.set("tab", "logs"); url.searchParams.set("logs", view); window.history.replaceState(null, "", url.toString());
    setTab("logs");
  }

  /** The one next step a failed deploy names: open the setting, the variables, Scaling, or a fresh deploy of the same branch. */
  function fixFailure(r: Rollout, fix: FailureFix) {
    if (fix.action === "deploy_again") { if (r.environmentId) setDeploy({ environmentId: r.environmentId, ref: r.branch ?? "main", changeTicket: "", stabilityReason: "" }); return; }
    if (fix.action === "settings") setFocusField(fix.field);
    if (fix.action === "variables") setFocusVariable(fix.variable ?? null);
    selectTab(fix.action === "settings" ? "settings" : fix.action === "variables" ? "environment" : "scaling");
  }

  async function settings(payload: Record<string, unknown>, done: string) {
    setBusy(true); setMessage(null);
    const r = await api("/api/control/hosting", { method: "POST", json: payload });
    setBusy(false);
    if (!r.ok) { setMessage({ text: r.message ?? errorText(r.error), tone: "warn" }); return false; }
    setMessage({ text: done, tone: "ok" }); await load(); return true;
  }

  async function runDeploy(d: DeployDraft) {
    setBusy(true); setMessage(null);
    const r = await api<{ executionId?: string }>(`/api/control/hosting/apps/${appId}/deploy`, { method: "POST", idempotent: true, json: { environmentId: d.environmentId, ref: d.ref, promotedFromExecutionId: d.promotedFromExecutionId, changeTicket: d.changeTicket || undefined, stabilityReason: d.stabilityReason || undefined, guardFixReason: d.guardFixReason?.trim() || undefined } });
    setBusy(false);
    // The production guard held it: keep the dialog open with the reason, and the fix-forward box when that is the way through.
    if (!r.ok && r.error.startsWith("guard_")) { setDeploy({ ...d, guard: { message: r.message ?? errorText(r.error), fixable: r.error === "guard_fix_reason_required" } }); return; }
    if (!r.ok) { setMessage({ text: errorText(r.error, `The deploy didn't start (${r.error}).`), tone: "warn" }); return; }
    setDeploy(null); setMessage({ text: d.promotedFromExecutionId ? "Promotion started. Follow it below." : "Deploy started. Follow it below.", tone: "ok" });
    setTab("deployments");
    const fresh = await load();
    const newest = fresh?.releases.find((x) => x.environmentId === d.environmentId);
    if (newest) setSelectedRollout(newest.id);
  }

  async function canaryAct(r: Rollout, env: string, action: "promote" | "advance" | "rollback") {
    const ask = action === "promote" ? `Send all of ${env}'s traffic to ${shortSha(r.commitSha)} now? The previous version stops.`
      : action === "rollback" ? `Roll back ${shortSha(r.commitSha)}? All of ${env}'s traffic goes back to the live version and the new copies stop.` : null;
    if (ask && !window.confirm(ask)) return;
    setBusy(true); setMessage(null);
    const res = await api<{ state: string; percent: number }>(`/api/control/hosting/apps/${appId}/canary`, { method: "POST", json: { rolloutId: r.id, action } });
    setBusy(false);
    if (!res.ok) { setMessage({ text: errorText(res.error), tone: "warn" }); await load(); return; }
    setMessage({ text: action === "promote" ? `${shortSha(r.commitSha)} now gets all of ${env}'s traffic. The server switches within seconds.` : action === "rollback" ? `Rolled back. ${env}'s traffic goes back to the live version within seconds.` : `${shortSha(r.commitSha)} now gets ${res.data.percent}% of ${env}'s traffic.`, tone: "ok" });
    await load();
  }

  async function rollback(r: Rollout, restore: string[] = []) {
    if (!r.executionId) return;
    setBusy(true); setMessage(null);
    const res = await api(`/api/control/hosting/apps/${appId}/rollback`, { method: "POST", idempotent: true, json: { executionId: r.executionId } });
    setBusy(false);
    // A refusal is shown inside the confirmation the person is looking at, not only at the top of the page.
    if (!res.ok) { setRollbackError(errorText(res.error, `The rollback didn't start (${res.error}).`)); return; }
    setPendingRollback(null);
    let note = `Going back to ${shortSha(r.commitSha)}. Traffic switches once it passes the health check; follow it below.`;
    // Secrets and flags the rollback leaves as they are now, asked back only when the person ticked them.
    if (restore.length) {
      const back = await api<{ outcomes: Array<{ ok: boolean; status: string; error?: string }> }>("/api/control/rollback-config", { method: "POST", json: { action: "restore", executionId: r.executionId, items: restore } });
      note += back.ok ? ` ${restoreSummary(back.data.outcomes)}` : " Asking to restore the ticked secrets and flags failed; do it from Secrets or Flags.";
    }
    setMessage({ text: note, tone: "ok" });
    const fresh = await load();
    const newest = fresh?.releases.find((x) => x.environmentId === r.environmentId);
    if (newest) setSelectedRollout(newest.id);
  }

  if (error === "app_not_found") return <p className="mt-8 text-sm text-zinc-300">This app no longer exists. <Link className="underline" href="/control/hosting">Back to Hosting</Link></p>;
  if (!data) return error ? <p className="mt-8 text-sm text-amber-200">{errorText(error)}</p> : <div className="mt-6 space-y-3" aria-busy="true" aria-label="Loading app"><div className="hosting-card h-12 animate-pulse" /><div className="hosting-card h-40 animate-pulse" /></div>;

  const { app } = data;
  const envOrder = data.environments;
  const openPreviews = data.previews.filter((p) => !p.removedAt).length;
  // The same "Needs you" as the Hosting overview, for this app only; a server's action opens the Server tab.
  const appAttention = attentionItems({
    servers: [...new Map(envOrder.filter((e) => e.server).map((e) => [e.server!.id, { id: e.server!.id, name: e.server!.name, health: e.server!.health, lastSeenAt: servers.find((s) => s.id === e.server!.id)?.lastSeenAt ?? null, load: null }])).values()],
    apps: [{ id: app.id, name: app.name, environments: envOrder.map((e) => ({
      targetId: e.targetId, environmentName: e.environmentName, tier: e.tier, serverName: e.server?.name ?? "", serverHealth: e.server?.health,
      running: e.current ? { commitSha: e.current.commitSha, at: e.current.finishedAt ?? e.current.createdAt } : null,
      last: e.latest ? { id: e.latest.id, status: e.latest.status, commitSha: e.latest.commitSha, at: e.latest.createdAt, why: e.latest.status === "failed" ? (e.latest.failure?.title ?? null) : null } : null,
      domainsNeedingDns: e.domains.flatMap((d) => (d.setup && domainNeedsYou(d.setup.step) ? [{ domain: d.domain, headline: d.setup.headline }] : [])),
      canary: e.canary?.canary?.state === "running" ? { rolloutId: e.canary.id, commitSha: e.canary.commitSha, percent: e.canary.canary.percent, steps: e.canary.canary.steps, step: e.canary.canary.step, byHand: e.canary.canary.stepMinutes === null } : null,
    })), firing: (ops?.alerts?.recent ?? []).filter((a) => a.state === "firing").map((a) => ({ id: a.id, kind: a.kind, summary: a.summary, startedAt: a.startedAt, environmentName: a.environmentName ?? "Preview" })) }],
  }, new Date(), { serverHref: () => `/control/hosting/apps/${appId}?tab=metrics` });

  return (
    <div className="hosting">
      <nav aria-label="Breadcrumb" className="text-xs text-zinc-400"><Link href="/control/hosting" className="hover:text-white">Hosting</Link> <span aria-hidden>/</span> <span className="text-zinc-200">{app.name}</span></nav>
      <header className="mt-2 flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <h1>{app.name}</h1>
          <p className="hosting-mono mt-1 text-xs text-zinc-400">{app.repositoryFullName} · {buildSummary(app)} · port {app.port}</p>
          <p className="mt-1"><Freshness at={live.at} failing={live.failing} onRetry={() => void live.refresh()} /></p>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          {envOrder[0]?.url && <a className="hosting-btn" href={envOrder.find((e) => e.current)?.url ?? envOrder[0].url} target="_blank" rel="noreferrer">Visit ↗</a>}
          <button type="button" className="hosting-btn hosting-btn-primary" disabled={envOrder.length === 0} onClick={() => setDeploy({ environmentId: envOrder[0]?.environmentId ?? "", ref: envOrder[0]?.current?.branch ?? "main", changeTicket: "", stabilityReason: "" })}>Deploy</button>
        </div>
      </header>

      {message && <p role="status" className={`mt-4 rounded-lg border p-3 text-sm ${message.tone === "ok" ? "border-emerald-400/30 bg-emerald-400/5 text-emerald-100" : "border-white/10 bg-white/4 text-amber-100"}`}>{message.text}</p>}

      <OpsStrip ops={strip} />
      <AttentionStrip items={appAttention} onChanged={async () => { await live.refresh(); await loadOps(); }} onLink={(href) => {
        // Links into this app switch the tab (and select a deployment) in place instead of reloading the page.
        const url = new URL(href, window.location.origin);
        if (url.pathname !== `/control/hosting/apps/${appId}`) return false;
        const t = url.searchParams.get("tab"); const r = url.searchParams.get("rollout");
        if (t && TABS.some(([id]) => id === t)) selectTab(t as TabId);
        if (r) setSelectedRollout(r);
        return true;
      }} />

      <ol className="hosting-pipeline mt-6" aria-label="Environments">
        {envOrder.length === 0 && <li className="hosting-card p-4 text-sm text-zinc-400">This app doesn&apos;t run in any environment yet. Add one under Settings.</li>}
        {envOrder.map((env, i) => {
          const next = envOrder[i + 1];
          const latest = env.latest;
          const working = latest && IN_PROGRESS.has(latest.status);
          const undo = !working && !env.canary ? previousGoodRelease(data.releases, { environmentId: env.environmentId, currentId: env.current?.id ?? null, currentSha: env.current?.commitSha ?? null, canaryId: null }) : null;
          const confirming = pendingRollback?.at === "card" && pendingRollback.release.id === undo?.id ? pendingRollback.release : null;
          return (
            <li key={env.targetId} className="hosting-card hosting-stage p-4">
              <div className="flex items-center gap-2"><p className="hosting-eyebrow">{env.environmentName}</p>{env.maintenance && <span className="hosting-pill py-0 text-[12px]" title="Visitors see the maintenance page. Turn it off in Settings → Routing and protection → Maintenance mode.">Maintenance mode</span>}<span className="ml-auto">{working ? <RolloutPill status={latest!.status} /> : latest?.status === "failed" ? <RolloutPill status="failed" /> : env.canary?.canary ? <StatusPill label={`Rolling out · ${env.canary.canary.percent}%`} tone="busy" live /> : env.current ? <StatusPill label="Live" tone="ok" live /> : <StatusPill label="Not deployed" tone="idle" />}</span></div>
              {env.current ? (<>
                <p className="mt-3 text-sm text-zinc-100"><span className="hosting-mono">{shortSha(env.current.commitSha)}</span>{env.current.branch ? <span className="text-zinc-400"> · {env.current.branch}</span> : null}</p>
                {env.current.commit?.title && <p className="hosting-commit-title mt-1 text-xs text-zinc-300" title={env.current.commit.title}>{env.current.commit.title}</p>}
              </>) : <p className="cockpit-empty-line mt-3">Nothing running</p>}
              <p className="mt-1 truncate text-xs text-zinc-400">{env.current ? `${timeAgo(env.current.finishedAt ?? env.current.createdAt)}${env.current.triggeredBy ? ` by ${env.current.triggeredBy}` : ""}` : `on ${env.server?.name ?? "a removed server"}`}</p>
              {env.canary?.canary && (
                <button type="button" className="mt-2 block w-full text-left text-xs text-zinc-300 hover:text-white" onClick={() => { setSelectedRollout(env.canary!.id); selectTab("deployments"); }}>
                  <span className="hosting-mono text-zinc-100">{shortSha(env.canary.commitSha)}</span> on {env.canary.canary.percent}% of traffic →
                  <span className="hosting-meter mt-1.5 block" aria-hidden><span style={{ width: `${env.canary.canary.percent}%` }} /></span>
                </button>
              )}
              {!working && latest?.status === "failed" && (
                <button type="button" className="mt-2 block w-full text-left text-xs text-red-200 hover:text-red-100" onClick={() => { setSelectedRollout(latest.id); selectTab("deployments"); }}>
                  {latest.failure?.title ?? "The last deploy failed"} →
                </button>
              )}
              {working && latest?.rollback && <p className="mt-2 text-xs text-zinc-300">Going back to <span className="hosting-mono text-zinc-100">{shortSha(latest.commitSha)}</span>; {env.current ? <><span className="hosting-mono">{shortSha(env.current.commitSha)}</span> serves until it passes the health check.</> : "nothing changes until it passes the health check."}</p>}
              {env.url && <a href={env.url} target="_blank" rel="noreferrer" className="hosting-mono mt-2 block truncate text-xs text-zinc-300 hover:text-white">{env.url.replace("https://", "")} ↗</a>}
              <div className="mt-3 flex flex-wrap gap-1">
                <button type="button" className="hosting-btn text-xs" onClick={() => setDeploy({ environmentId: env.environmentId, ref: env.current?.branch ?? "main", changeTicket: "", stabilityReason: "" })}>Deploy</button>
                {next && env.current?.executionId && env.current.branch && next.current?.commitSha !== env.current.commitSha && (
                  <button type="button" className="hosting-btn text-xs" onClick={() => setDeploy({ environmentId: next.environmentId, ref: env.current!.branch!, promotedFromExecutionId: env.current!.executionId!, fromLabel: `${shortSha(env.current!.commitSha)} from ${env.environmentName}`, changeTicket: "", stabilityReason: "" })}>Promote to {next.environmentName} →</button>
                )}
                {undo && !confirming && <button type="button" className="hosting-btn text-xs" disabled={busy} onClick={() => setPendingRollback({ release: undo, at: "card" })} title={`Run ${shortSha(undo.commitSha)} from ${timeAgo(undo.createdAt)} again`}>↶ Back to <span className="hosting-mono">{shortSha(undo.commitSha)}</span></button>}
              </div>
              {confirming && <RollbackConfirm appId={data.app.id} to={confirming} from={env.current} envName={env.environmentName} busy={busy} error={rollbackError} onConfirm={(restore) => void rollback(confirming, restore)} onCancel={() => setPendingRollback(null)} />}
            </li>
          );
        })}
      </ol>

      <div role="tablist" aria-label="App sections" className="mt-8 flex max-w-full gap-1 overflow-x-auto border-b border-white/[0.07]">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`hosting-tab-${id}`} aria-selected={tab === id} aria-controls={`hosting-panel-${id}`} onClick={() => selectTab(id)}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] transition ${tab === id ? "border-zinc-100 text-zinc-50" : "border-transparent text-zinc-400 hover:text-white"}`}>
            {label}{id === "previews" && openPreviews > 0 ? <span className="ml-1.5 rounded-full bg-white/10 px-1.5 text-[12px]">{openPreviews}</span> : null}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`hosting-panel-${tab}`} aria-labelledby={`hosting-tab-${tab}`} className="mt-6">
        {tab === "deployments" && <Deployments data={data} reload={load} selected={selectedRollout} onSelect={setSelectedRollout} pendingRollback={pendingRollback} rollbackError={rollbackError} onAskRollback={setPendingRollback} onRollback={rollback} onCanary={canaryAct} onFix={fixFailure} busy={busy} onShowIssue={(issue) => { setLogsIssue(issue); openLogs("runtime"); }} onOpenErrors={() => openLogs("errors")} />}
        {tab === "observability" && <><ObservabilityTab ops={ops} range={range} setRange={setRange} /><WatchForApp appId={appId} /></>}
        {tab === "analytics" && <AnalyticsTab appId={data.app.id} />}
        {tab === "speed" && <SpeedTab appId={data.app.id} />}
        {tab === "usage" && <UsageTab appId={data.app.id} onSetLimits={() => { selectTab("settings"); setTimeout(() => { const el = document.getElementById("usage-limits"); el?.scrollIntoView({ block: "center" }); el?.querySelector("input")?.focus(); }, 80); }} />}
        {tab === "activity" && <ActivityTab appId={data.app.id} onOpen={(t, rolloutId) => { selectTab(t); if (rolloutId) setSelectedRollout(rolloutId); }} />}
        {tab === "scaling" && <ScalingTab ops={ops} act={opsAction} busy={busy} after={(env, canEdit) => env.gradualRollout ? <GradualRolloutCard key={`${env.targetId}:${JSON.stringify(env.gradualRollout)}`} envName={env.environmentName} targetId={env.targetId} value={env.gradualRollout} act={opsAction} busy={busy} canEdit={canEdit} /> : null} />}
        {tab === "jobs" && <JobsTab ops={ops} act={opsAction} busy={busy} />}
        {tab === "previews" && <Previews data={data} selected={selectedRollout} onSelect={setSelectedRollout} ops={ops} act={opsAction} busy={busy} />}
        {tab === "logs" && <LogsTab data={data} initialIssue={logsIssue} />}
        {tab === "domains" && <Domains data={data} busy={busy} save={settings} reload={load} />}
        {tab === "environment" && <Environment key={data.app.secretNames.join()} data={data} busy={busy} save={settings} focusVariable={focusVariable} onFocused={() => setFocusVariable(null)}
          canCopy={Boolean(ops?.canEdit)}
          onCopy={async (key, environmentId, value, from) => {
            const variables = { ...(ops?.variables ?? {}), [environmentId]: { ...(ops?.variables?.[environmentId] ?? {}), [key]: value } };
            const envName = data.environments.find((e) => e.environmentId === environmentId)?.environmentName ?? "this environment";
            return (await opsAction({ action: "variables", variables }, `${key} set for ${envName} with ${from}'s value. It applies from the next deploy.`)).ok;
          }}
          onDeploy={(environmentId) => { const env = data.environments.find((e) => e.environmentId === environmentId); if (env) setDeploy({ environmentId, ref: env.current?.branch ?? "main", changeTicket: "", stabilityReason: "" }); }} extra={<AppVariablesPanel ops={ops} act={opsAction} busy={busy} environments={data.environments} shared={data.sharedVariables ?? []} />} />}
        {tab === "metrics" && <MetricsTab data={data} />}
        {tab === "settings" && <Settings key={JSON.stringify(data.app)} focusField={focusField} onFocused={() => setFocusField(null)} onNotice={(text) => setMessage({ text, tone: "ok" })} data={data} servers={servers} busy={busy} save={settings} automation={<><PrivateNetworkPanel slug={data.app.slug} port={data.app.port} /><WorkerPanel ops={ops} act={opsAction} busy={busy} /><PreDeployPanel ops={ops} act={opsAction} busy={busy} /><DiskPanel ops={ops} act={opsAction} busy={busy} appName={data.app.name} /><RoutingPanel ops={ops} act={opsAction} busy={busy} /><AlertsPanel ops={ops} act={opsAction} busy={busy} /><LogDrainPanel ops={ops} act={opsAction} busy={busy} /><AutomationPanel ops={ops} act={opsAction} busy={busy} /></>} onDeleted={() => router.push("/control/hosting")} />}
      </div>

      {deploy && (
        <div className="hosting-dialog" role="dialog" aria-modal="true" aria-labelledby="hosting-deploy-title" onKeyDown={(e) => { if (e.key === "Escape") setDeploy(null); }}>
          <div className="hosting-card p-4">
            <h2 id="hosting-deploy-title" className="text-base font-medium">{deploy.promotedFromExecutionId ? "Promote" : "Deploy"} {app.name}</h2>
            <p className="mt-1 text-xs text-zinc-400">{deploy.promotedFromExecutionId ? `Runs ${deploy.fromLabel}, the same release, in the next environment.` : "V19 resolves the branch to one commit, checks the environment's rules, then the server builds (or pulls) and switches traffic only after the health check passes."}</p>
            <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void runDeploy(deploy); }}>
              <label className="hosting-field">Environment<select className="hosting-input" value={deploy.environmentId} disabled={Boolean(deploy.promotedFromExecutionId)} onChange={(e) => setDeploy({ ...deploy, environmentId: e.target.value, guard: undefined, guardFixReason: undefined })}>{envOrder.map((e) => <option key={e.environmentId} value={e.environmentId}>{e.environmentName}</option>)}</select></label>
              <label className="hosting-field">Branch or tag<input className="hosting-input hosting-mono" value={deploy.ref} disabled={Boolean(deploy.promotedFromExecutionId)} onChange={(e) => setDeploy({ ...deploy, ref: e.target.value })} required autoFocus={!deploy.promotedFromExecutionId} /></label>
              <details className="text-xs text-zinc-400"><summary className="cursor-pointer text-zinc-300">Change ticket and stability reason</summary>
                <div className="mt-3 space-y-3">
                  <label className="hosting-field">Change ticket (when the environment requires one)<input className="hosting-input" value={deploy.changeTicket} onChange={(e) => setDeploy({ ...deploy, changeTicket: e.target.value })} placeholder="CHG0012345" /></label>
                  <label className="hosting-field">Reason to deploy during a stability warning<input className="hosting-input" value={deploy.stabilityReason} onChange={(e) => setDeploy({ ...deploy, stabilityReason: e.target.value })} /></label>
                </div>
              </details>
              {deploy.guard && (
                <div className="space-y-2 rounded-md border border-zinc-700 p-3 text-xs" role="status">
                  <p className="font-medium text-zinc-200">Held by the production guard</p>
                  <p className="text-zinc-400">{deploy.guard.message}</p>
                  {deploy.guard.fixable && <label className="hosting-field">What this deploy fixes (fix forward, at least 20 characters, recorded in the audit log)<textarea className="hosting-input" rows={2} maxLength={500} value={deploy.guardFixReason ?? ""} onChange={(e) => setDeploy({ ...deploy, guardFixReason: e.target.value })} /></label>}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" className="hosting-btn" onClick={() => setDeploy(null)}>Cancel</button>
                <button type="submit" className="hosting-btn hosting-btn-primary" disabled={busy || !deploy.environmentId || !deploy.ref.trim() || (deploy.guard?.fixable === true && (deploy.guardFixReason ?? "").trim().length < 20)}>{busy ? "Starting…" : deploy.guard?.fixable ? "Fix forward" : deploy.promotedFromExecutionId ? "Promote" : "Deploy"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function Deployments({ data, reload, selected, onSelect, pendingRollback, rollbackError, onAskRollback, onRollback, onCanary, onFix, busy, onShowIssue, onOpenErrors }: { data: Detail; reload: () => Promise<unknown>; selected: string | null; onSelect: (id: string | null) => void; pendingRollback: { release: Rollout; at: "card" | "list" | "health" } | null; rollbackError: string | null; onAskRollback: (p: { release: Rollout; at: "card" | "list" | "health" } | null) => void; onRollback: (r: Rollout, restore?: string[]) => void; onCanary: (r: Rollout, env: string, action: "promote" | "advance" | "rollback") => void; onFix: (r: Rollout, fix: FailureFix) => void; busy: boolean; onShowIssue: (issue: RuntimeIssueFilter) => void; onOpenErrors: () => void }) {
  const envName = (id: string | null) => data.environments.find((e) => e.environmentId === id)?.environmentName ?? "environment";
  const currentIds = new Set(data.environments.map((e) => e.current?.id).filter(Boolean));
  const canaryIds = new Set(data.environments.map((e) => e.canary?.id).filter(Boolean));
  // Filters live in the address, so a filtered list can be shared; read once on mount.
  const [finder, setFinderState] = useState<FinderState>(EMPTY_FINDER);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setFinderState(parseFinder(new URL(window.location.href).searchParams)); }, []);
  const finderCtx = useMemo(() => ({
    currentIds: new Set(data.environments.flatMap((e) => [e.current?.id, e.canary?.id]).filter((id): id is string => Boolean(id))),
    envNames: new Map(data.environments.map((e) => [e.environmentId, e.environmentName])),
  }), [data.environments]);
  const listed = useMemo(() => filterReleases(data.releases, finder, finderCtx), [data.releases, finder, finderCtx]);
  const facets = useMemo(() => finderFacets(data.releases, finder, finderCtx, data.environments.map((e) => e.environmentId)), [data.releases, finder, finderCtx, data.environments]);
  const summary = finderSummary(listed.length, data.releases.length, finder, finderCtx);
  const setFinder = (next: FinderState) => {
    setFinderState(next);
    const url = new URL(window.location.href); writeFinder(url.searchParams, next); window.history.replaceState(null, "", url.toString());
    // Show the newest match on the right, so the detail always belongs to the list beside it.
    const first = filterReleases(data.releases, next, finderCtx)[0];
    if (first && first.id !== selected) onSelect(first.id);
  };
  // "/" jumps to the search box, as on most developer tools; never while typing somewhere else.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
      e.preventDefault(); searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Release health is read on its own (it counts logs and traffic), again whenever a release goes live or is replaced.
  const health = useReleaseHealth(data.app.id, data.releases.map((r) => `${r.id}:${r.status}:${r.canary?.state ?? ""}`).join(","));
  const fallback = listed[0] ?? data.releases[0];
  const shownRollout = data.releases.find((r) => r.id === selected) ?? fallback;
  const shownEnv = data.environments.find((e) => e.environmentId === shownRollout?.environmentId);
  const shown = selected && data.releases.some((r) => r.id === selected) ? selected : fallback?.id ?? null;
  if (data.releases.length === 0) return <p className="cockpit-empty-line">No deployments yet. Press Deploy to run the first one.</p>;
  return (
    <>
    <ReleaseTracks environments={data.environments} releases={data.releases} currentIds={currentIds as Set<string>} selected={shown} onSelect={onSelect} />
    <div className="grid gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
      {data.releases.length > 1 && (
        <div className="hosting-finder" role="search" aria-label="Find a deployment">
          <input ref={searchRef} type="search" className="hosting-input mt-0" value={finder.find} maxLength={200} placeholder="Find by commit, message, branch, person or error   /" aria-label="Find a deployment by commit, message, branch, person or error"
            onChange={(e) => setFinder({ ...finder, find: e.target.value })} onKeyDown={(e) => { if (e.key === "Escape" && finder.find) { e.stopPropagation(); setFinder({ ...finder, find: "" }); } }} />
          <div className="hosting-segment hosting-finder-outcomes" role="group" aria-label="Outcome">
            {FINDER_OUTCOMES.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={finder.outcome === id} disabled={id !== "all" && finder.outcome !== id && facets.outcomes[id] === 0} onClick={() => setFinder({ ...finder, outcome: id })}>
                {label} <span className="hosting-finder-count">{facets.outcomes[id]}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {facets.environments.length > 1 && (
              <select className="hosting-input hosting-input-inline mt-0" aria-label="Environment" value={finder.env} onChange={(e) => setFinder({ ...finder, env: e.target.value })}>
                <option value="all">Every environment</option>
                {facets.environments.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.count})</option>)}
              </select>
            )}
            {facets.branches.length > 1 && (
              <select className="hosting-input hosting-input-inline hosting-mono mt-0" aria-label="Branch" value={finder.branch} onChange={(e) => setFinder({ ...finder, branch: e.target.value })}>
                <option value="all">Every branch</option>
                {facets.branches.map((b) => <option key={b.name} value={b.name}>{b.name} ({b.count})</option>)}
              </select>
            )}
          </div>
          {summary && (
            <p className="flex flex-wrap items-center gap-2 text-xs text-zinc-400" aria-live="polite">
              <span>{summary}</span>
              <button type="button" className="hosting-btn hosting-btn-quiet text-xs" onClick={() => setFinder(EMPTY_FINDER)}>Clear filters</button>
            </p>
          )}
        </div>
      )}
      <ol className="hosting-timeline space-y-1.5" aria-label={isFiltered(finder) ? "Matching deployments, newest first" : "Deployments, newest first"}>
        {listed.map((r) => {
          // A healthy deploy that is no longer the environment's current one ran and was replaced by a newer one.
          const replaced = r.status === "healthy" && !currentIds.has(r.id) && !canaryIds.has(r.id);
          const tone = (replaced ? "idle" : r.status === "healthy" ? "ok" : r.status === "failed" ? "bad" : IN_PROGRESS.has(r.status) ? "busy" : "idle") as "ok" | "bad" | "busy" | "idle";
          const rEnv = data.environments.find((e) => e.environmentId === r.environmentId);
          const envCurrent = rEnv?.current;
          const canRollback = !currentIds.has(r.id) && !canaryIds.has(r.id) && canRollBackTo(r, { currentId: envCurrent?.id ?? null, currentSha: envCurrent?.commitSha ?? null, canaryId: rEnv?.canary?.id ?? null });
          return (
            <li key={r.id}>
              <StatusDot tone={tone} live={IN_PROGRESS.has(r.status)} />
              <div className={`rounded-lg border px-3 py-2 ${shown === r.id ? "border-white/20 bg-white/[0.04]" : "border-transparent hover:bg-white/[0.02]"}`}>
                <button type="button" className="block w-full text-left" onClick={() => onSelect(r.id)} aria-pressed={shown === r.id}>
                  <span className="flex flex-wrap items-center gap-2 text-sm"><span className="hosting-mono text-zinc-100">{shortSha(r.commitSha)}</span><span className="text-zinc-400">{r.branch ?? ""}</span><span className="text-zinc-500">→ {envName(r.environmentId)}</span>
                    {currentIds.has(r.id) && <span className="hosting-pill py-0 text-[12px]">current</span>}{r.rollback && <span className="hosting-pill py-0 text-[12px]">rollback</span>}{r.promoted && <span className="hosting-pill py-0 text-[12px]">promoted</span>}{r.address?.state === "live" && <span className="hosting-pill py-0 text-[12px]">own address</span>}
                    {r.canary && <span className="hosting-pill py-0 text-[12px]">{r.canary.state === "running" ? `gradual · ${r.canary.percent}%` : r.canary.state === "rolled_back" ? "gradual · rolled back" : "gradual"}</span>}<ReleaseHealthPill health={health[r.id]} /></span>
                  {r.commit?.title && <span className="hosting-commit-title mt-1 block text-sm text-zinc-200" title={r.commit.title}>{r.commit.title}</span>}
                  <span className="mt-1 block text-xs text-zinc-400">{canaryIds.has(r.id) ? "Rolling out gradually beside the live version" : r.canary?.state === "rolled_back" ? "Rolled back during its gradual rollout" : replaced ? "Ran, then replaced by a newer deploy" : (ROLLOUT_LABEL[r.status] ?? r.status)} · {timeAgo(r.createdAt)}{r.triggeredBy ? ` · ${r.triggeredBy}` : ""}{durationLabel(r.startedAt ?? r.createdAt, r.finishedAt) ? ` · took ${durationLabel(r.startedAt ?? r.createdAt, r.finishedAt)}` : ""}</span>
                  {r.status === "cancelled" && r.reason && <span className="mt-1 block text-xs text-zinc-400">{r.reason}</span>}
                  {(r.status === "failed" || r.canary?.state === "rolled_back") && (r.failure?.title ?? r.reason) && <span className="mt-1 block text-xs text-red-200">{r.failure?.title ?? r.reason}</span>}
                </button>
                {IN_PROGRESS.has(r.status) && <CancelDeploy key={`cancel-${r.id}`} appId={data.app.id} rolloutId={r.id} step={r.status} onDone={reload} />}
                {canRollback && !(pendingRollback?.at === "list" && pendingRollback.release.id === r.id) && <button type="button" disabled={busy} className="hosting-btn mt-2 text-xs" onClick={() => onAskRollback({ release: r, at: "list" })}>Roll back to this</button>}
                {canRollback && pendingRollback?.at === "list" && pendingRollback.release.id === r.id && <RollbackConfirm appId={data.app.id} to={r} from={envCurrent ?? null} envName={envName(r.environmentId)} busy={busy} error={rollbackError} onConfirm={(restore) => onRollback(r, restore)} onCancel={() => onAskRollback(null)} />}
              </div>
            </li>
          );
        })}
      </ol>
      </div>
      <div className="min-w-0 space-y-4">
        {shownRollout?.canary && (
          <CanaryPanel envName={envName(shownRollout.environmentId)} canary={shownRollout.canary} newSha={shownRollout.commitSha} busy={busy}
            liveSha={(shownRollout.canary.state === "running" ? shownEnv?.current?.commitSha : null) ?? null}
            onAct={(action) => onCanary(shownRollout, envName(shownRollout.environmentId), action)} />
        )}
        {shownRollout && shownRollout.id === shown && shownRollout.status === "failed" && shownRollout.failure && (
          <FailureCard failure={shownRollout.failure} canEdit={data.canEdit} onFix={(fix) => onFix(shownRollout, fix)}
            previousSha={(() => { const cur = shownEnv?.current; return cur && new Date(cur.createdAt) < new Date(shownRollout.createdAt) ? shortSha(cur.commitSha) : null; })()} />
        )}
        {shownRollout && shownRollout.id === shown && (() => {
          // A live release that is clearly worse offers to go back to the one before it, in place.
          const h = health[shownRollout.id];
          const back = h?.verdict === "worse" && h.current && h.previous ? data.releases.find((x) => x.id === h.previous!.id) ?? null : null;
          const envCurrent = shownEnv?.current ?? null;
          const canBack = !!back && envCurrent?.id === shownRollout.id && canRollBackTo(back, { currentId: envCurrent.id, currentSha: envCurrent.commitSha, canaryId: shownEnv?.canary?.id ?? null });
          const asking = canBack && pendingRollback?.at === "health" && pendingRollback.release.id === back!.id;
          const action = !canBack ? null : asking
            ? <RollbackConfirm appId={data.app.id} to={back!} from={envCurrent} envName={envName(shownRollout.environmentId)} busy={busy} error={rollbackError} onConfirm={(restore) => onRollback(back!, restore)} onCancel={() => onAskRollback(null)} />
            : <button type="button" disabled={busy} className="hosting-btn text-xs" onClick={() => onAskRollback({ release: back!, at: "health" })}>Roll back to {shortSha(back!.commitSha)}</button>;
          return <ReleaseHealthCard health={h} onSelect={onSelect} onOpenErrors={onOpenErrors} action={action}
            onShowLines={(i, environmentId) => onShowIssue({ fingerprint: i.fingerprint, title: i.title, environmentId })} />;
        })()}
        {shownRollout && shownRollout.id === shown && <ReleaseChangesCard key={`changes-${shownRollout.id}`} appId={data.app.id} releaseId={shownRollout.id} onSelect={onSelect} />}
        {shownRollout && shownRollout.id === shown && <BuildStrip release={shownRollout} releases={data.releases} />}
        {shownRollout && shownRollout.id === shown && <ReleaseAddress key={`address-${shownRollout.id}`} appId={data.app.id} release={shownRollout} hasPreviewServer={Boolean(data.app.previewServerId)} onChanged={reload} />}
        {shown && <LogViewer key={shown} rolloutId={shown} title="Build and deploy output" replaced={!currentIds.has(shown) && !canaryIds.has(shown)} />}
      </div>
    </div>
    </>
  );
}
const ROLLOUT_LABEL: Record<string, string> = { pending: "Queued", building: "Building", pulling: "Downloading image", starting: "Starting and checking health", healthy: "Live", failed: "Failed; the previous version kept serving", superseded: "Replaced by a newer deploy", removed: "Removed", cancelled: "Cancelled before it went live; the previous version kept serving" };

function Previews({ data, selected, onSelect, ops, act, busy }: { data: Detail; selected: string | null; onSelect: (id: string | null) => void; ops: Ops | null; act: OpsAction; busy: boolean }) {
  const uploads = data.uploads ?? [];
  const branches = data.branchPreviews ?? [];
  const shownUpload = selected && uploads.some((u) => u.id === selected) ? selected : null;
  const shownBranch = !shownUpload && selected && branches.some((b) => b.id === selected) ? selected : null;
  const uploadPanel = <UploadsPanel uploads={uploads} appSlug={data.app.slug} selected={shownUpload} onSelect={onSelect} />;
  const uploadLog = shownUpload ? <LogViewer key={shownUpload} rolloutId={shownUpload} title="Folder deployment build and output" linkTab="previews" />
    : shownBranch ? <LogViewer key={shownBranch} rolloutId={shownBranch} title="Branch preview build and output" linkTab="previews" /> : null;
  const shown = shownUpload || shownBranch ? null : selected && data.previews.some((r) => r.id === selected) ? selected : data.previews.find((p) => !p.removedAt)?.id ?? null;
  let prs: ReactNode;
  if (!data.app.previewsEnabled) prs = <p className="text-sm text-zinc-400">Pull-request previews are off for this app. Turn them on under Settings.</p>;
  else if (data.previews.length === 0) prs = <p className="text-sm text-zinc-400">No previews yet. Open a pull request in {data.app.repositoryFullName} and V19 builds it on your server with its own HTTPS address. Forks never get a preview.</p>;
  else prs = (
    <ul className="space-y-2" aria-label="Pull-request previews">
      {data.previews.map((p) => (
        <li key={p.id} className={`hosting-card p-3 ${shown === p.id ? "border-white/20" : ""}`}>
          <button type="button" className="block w-full text-left" onClick={() => onSelect(p.id)} aria-pressed={shown === p.id}>
            <span className="flex items-center gap-2 text-sm"><span className="text-zinc-400">#{p.pullRequestNumber}</span><span className="truncate text-zinc-100">{p.pullRequestTitle || p.branch}</span><span className="ml-auto"><RolloutPill status={p.status} /></span></span>
            <span className="hosting-mono mt-1 block text-xs text-zinc-400">{p.branch} · {shortSha(p.commitSha)} · {timeAgo(p.createdAt)}</span>
          </button>
          {p.url && p.status === "healthy" && <a href={p.url} target="_blank" rel="noreferrer" className="hosting-mono mt-2 block truncate text-xs text-zinc-200 hover:text-white">{p.url.replace("https://", "")} ↗</a>}
          {p.url && p.status === "healthy" && <ShareLink rolloutId={p.id} act={act} signInOn={Boolean(ops?.routing?.memberSignIn)} />}
          {p.removedAt && <p className="mt-1 text-xs text-zinc-500">Pull request closed; preview removed {timeAgo(p.removedAt)}.</p>}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <div className="space-y-6">
        <section><h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-400">Pull requests</h3>{prs}</section>
        <BranchPreviewsPanel signInOn={Boolean(ops?.routing?.memberSignIn)} rows={branches} patterns={ops ? (ops.routing?.branchPreviews ?? []) : null} domains={ops ? (ops.routing?.branchDomains ?? []) : null} setupCard={(domain, setup) => <DomainSetupCard domain={domain} setup={setup} onAddPartner={null} busy={busy} />} previewsEnabled={data.app.previewsEnabled} canEdit={Boolean(ops?.canEdit)} busy={busy} act={act} selected={shownBranch} onSelect={onSelect} />
        {uploadPanel}
      </div>
      <div className="min-w-0">{uploadLog ?? (shown && <LogViewer key={shown} rolloutId={shown} title="Preview build and output" linkTab="previews" />)}</div>
    </div>
  );
}

/** Logs: the request log (errors, slow requests and a sample), what the live app printed, or one environment's build, deploy and app output. */
type LogsView = "requests" | "runtime" | "errors" | "output";
const LOGS_VIEWS: readonly LogsView[] = ["requests", "runtime", "errors", "output"];

function LogsTab({ data, initialIssue = null }: { data: Detail; initialIssue?: RuntimeIssueFilter | null }) {
  // Alerts about a new error link straight here (?tab=logs&logs=errors). The tab renders after the app loads, in the browser.
  const [view, setViewState] = useState<LogsView>(() => {
    if (initialIssue) return "runtime";
    const v = typeof window === "undefined" ? null : new URL(window.location.href).searchParams.get("logs");
    return v && (LOGS_VIEWS as readonly string[]).includes(v) ? (v as LogsView) : "requests";
  });
  const [issue, setIssue] = useState<RuntimeIssueFilter | null>(initialIssue);
  const setView = (v: LogsView) => {
    setViewState(v); if (v !== "runtime") setIssue(null);
    const url = new URL(window.location.href); if (v === "requests") url.searchParams.delete("logs"); else url.searchParams.set("logs", v); window.history.replaceState(null, "", url.toString());
  };
  return (
    <div className="space-y-4">
      <div className="hosting-segment" role="group" aria-label="Kind of log">
        <button type="button" aria-pressed={view === "requests"} onClick={() => setView("requests")}>Requests</button>
        <button type="button" aria-pressed={view === "runtime"} onClick={() => setView("runtime")}>Runtime</button>
        <button type="button" aria-pressed={view === "errors"} onClick={() => setView("errors")}>Errors</button>
        <button type="button" aria-pressed={view === "output"} onClick={() => setView("output")}>Build and app output</button>
      </div>
      {view === "requests" ? <RequestLogView appId={data.app.id} />
        : view === "runtime" ? <RuntimeLogView key={issue?.fingerprint ?? "all"} appId={data.app.id} issue={issue} onClearIssue={() => setIssue(null)} />
        : view === "errors" ? <ErrorIssuesView appId={data.app.id} onShowLines={(i) => { setIssue({ fingerprint: i.fingerprint, title: i.title, environmentId: i.environmentId }); setView("runtime"); }} />
        : <LiveLogs data={data} />}
    </div>
  );
}

function LiveLogs({ data }: { data: Detail }) {
  const running = data.environments.filter((e) => e.current);
  const [envId, setEnvId] = useState(running[0]?.environmentId ?? "");
  const env = running.find((e) => e.environmentId === envId) ?? running[0];
  if (!env?.current) return <p className="cockpit-empty-line">Nothing is running yet. Live output appears here once a deploy is live.</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className="hosting-field flex items-center gap-2">Environment<select className="hosting-input hosting-input-inline" value={env.environmentId} onChange={(e) => setEnvId(e.target.value)}>{running.map((e) => <option key={e.environmentId} value={e.environmentId}>{e.environmentName}</option>)}</select></label>
        <p className="text-xs text-zinc-400">Showing <span className="hosting-mono text-zinc-200">{shortSha(env.current.commitSha)}</span>. Press “Follow live output” to stream the app&apos;s own output for two minutes.</p>
      </div>
      <LogViewer key={env.current.id} rolloutId={env.current.id} title={`${data.app.name} in ${env.environmentName}`} />
    </div>
  );
}

function Section({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return <section className="hosting-card p-4"><h2 className="text-sm font-medium">{title}</h2>{note && <p className="mt-1 text-xs text-zinc-400">{note}</p>}<div className="mt-4">{children}</div></section>;
}

type Save = (payload: Record<string, unknown>, done: string) => Promise<boolean>;

const DOMAIN_PILL: Record<DomainStep, string> = {
  waiting_server: "Waiting for the server", dns_unknown: "Couldn't check DNS", add_record: "Needs a DNS record", fix_record: "Points elsewhere",
  remove_ipv6: "Stray IPv6 record", waiting_https: "Issuing HTTPS", https_failed: "HTTPS not ready", ready: "Ready",
};
const RECORD_ACTION: Record<DomainRecord["action"], string> = { add: "Add", change: "Change to", remove: "Remove" };

function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="hosting-record-copy hosting-mono" aria-label={`Copy ${label}`} onClick={() => { void navigator.clipboard?.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
      {value}<span className="text-[12px] text-zinc-500">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

function DomainSetupCard({ domain, setup, onAddPartner, busy }: { domain: string; setup: DomainSetup; onAddPartner: (() => void) | null; busy: boolean }) {
  return (
    <div className="hosting-domain-setup" data-tone={setup.tone}>
      <p className="text-sm font-medium text-zinc-100">{setup.headline}</p>
      {setup.detail && <p className="mt-1 text-xs text-zinc-400">{setup.detail}</p>}
      {setup.records.length > 0 && (
        <table className="hosting-record-table mt-3" aria-label={`DNS records for ${domain}`}>
          <thead><tr><th scope="col">Do</th><th scope="col">Type</th><th scope="col">Name</th><th scope="col">Value</th><th scope="col">Answers today</th></tr></thead>
          <tbody>
            {setup.records.map((r) => (
              <tr key={`${r.type}:${r.value}`}>
                <td>{RECORD_ACTION[r.action]}</td>
                <td className="hosting-mono">{r.type}</td>
                <td><CopyValue value={r.name} label={`the name for ${domain}`} /></td>
                <td>{r.action === "remove" ? <span className="hosting-mono text-zinc-300">{r.value}</span> : <CopyValue value={r.value} label={`the address for ${domain}`} />}</td>
                <td className="hosting-mono text-zinc-400">{r.now.length ? r.now.join(", ") : "nothing"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {setup.records.length > 0 && <p className="mt-2 text-xs text-zinc-500">In the DNS settings for <span className="hosting-mono text-zinc-300">{setup.zone}</span>. {setup.records.some((r) => r.name === "@") && <> Name &ldquo;@&rdquo; means {setup.zone} itself.</>}</p>}
      {onAddPartner && setup.partner && <button type="button" disabled={busy} className="hosting-btn hosting-btn-quiet mt-3 text-xs" onClick={onAddPartner}>Add {setup.partner} too</button>}
    </div>
  );
}

function Domains({ data, busy, save, reload }: { data: Detail; busy: boolean; save: Save; reload: () => Promise<unknown> }) {
  const [adding, setAdding] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number>(() => Date.now());
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15000); return () => clearInterval(t); }, []);
  useEffect(() => { setCheckedAt(Date.now()); }, [data]);
  const hasCustom = data.environments.some((e) => e.domains.some((d) => d.kind === "custom"));
  return (
    <div className="space-y-4">
      {hasCustom && (
        <div className="flex flex-wrap items-center justify-end gap-3 text-xs text-zinc-400">
          <span aria-live="polite">{checking ? "Looking up DNS…" : `DNS checked ${timeAgo(new Date(checkedAt))}`}</span>
          <button type="button" className="hosting-btn text-xs" disabled={checking} onClick={async () => { setChecking(true); await reload(); setChecking(false); setCheckedAt(Date.now()); }}>Check again</button>
        </div>
      )}
      {data.environments.map((env) => {
        const custom = env.domains.filter((d) => d.kind === "custom").map((d) => d.domain);
        const place = (domains: string[]) => save({ action: "place_app", appId: data.app.id, environmentId: env.environmentId, serverId: env.server?.id, domains }, "Domains saved. The server picks them up within a minute.");
        return (
          <Section key={env.targetId} title={env.environmentName} note={env.server?.publicIp ? <>Custom domains point at <span className="hosting-mono text-zinc-200">{env.server.publicIp}</span> with an A record. HTTPS certificates are issued and renewed on their own.</> : "The server hasn't reported its public address yet."}>
            <ul className="divide-y divide-white/[0.07]">
              {env.domains.map((d) => {
                const https = d.https ? (d.https.ok ? { label: `HTTPS valid${d.https.validTo ? ` until ${new Date(d.https.validTo).toLocaleDateString()}` : ""}`, tone: "ok" as const } : { label: "HTTPS not ready", tone: "warn" as const }) : { label: "HTTPS check pending", tone: "idle" as const };
                const setup = d.kind === "custom" ? d.setup : null;
                const partnerFits = Boolean(setup?.partner) && custom.length < 5;
                return (
                  <li key={d.domain} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                    <a href={`https://${d.domain}`} target="_blank" rel="noreferrer" className="hosting-mono text-zinc-100 hover:underline">{d.domain}</a>
                    {d.kind === "default" && <span className="hosting-pill py-0 text-[12px]">default address</span>}
                    {d.redirectsTo && <span className="hosting-pill py-0 text-[12px]" title="Set in Settings → Routing and protection → Domain redirects">redirects to {d.redirectsTo}</span>}
                    <span className="ml-auto flex flex-wrap gap-2">
                      {setup ? <StatusPill label={DOMAIN_PILL[setup.step]} tone={setup.tone} /> : <StatusPill label={https.label} tone={https.tone} />}
                    </span>
                    {d.kind === "custom" && data.canEdit && <button type="button" disabled={busy} className="hosting-btn hosting-btn-quiet text-xs" onClick={() => void place(custom.filter((x) => x !== d.domain))}>Remove</button>}
                    {setup && (setup.step !== "ready" || (partnerFits && data.canEdit)) && (
                      <div className="w-full">
                        {setup.step === "ready"
                          ? <p className="text-xs text-zinc-400">{setup.detail} <button type="button" disabled={busy} className="ml-1 text-zinc-200 underline-offset-2 hover:underline" onClick={() => void place([...custom, setup.partner!])}>Add {setup.partner} too</button></p>
                          : <DomainSetupCard domain={d.domain} setup={setup} busy={busy} onAddPartner={data.canEdit && partnerFits ? () => void place([...custom, setup.partner!]) : null} />}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {data.canEdit && env.server && (
              <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); const v = (adding[env.targetId] ?? "").trim().toLowerCase(); if (v && await place([...custom, v])) setAdding({ ...adding, [env.targetId]: "" }); }}>
                <input className="hosting-input hosting-input-inline hosting-mono min-w-[16rem]" placeholder="app.example.com" aria-label={`Add a domain to ${env.environmentName}`} value={adding[env.targetId] ?? ""} onChange={(e) => setAdding({ ...adding, [env.targetId]: e.target.value })} />
                <button type="submit" className="hosting-btn" disabled={busy || !(adding[env.targetId] ?? "").trim()}>Add domain</button>
              </form>
            )}
          </Section>
        );
      })}
    </div>
  );
}

function appPayload(app: App, patch: Partial<App> = {}) {
  const a = { ...app, ...patch };
  return { action: "update_app", appId: app.id, name: a.name, slug: a.slug, repositoryFullName: a.repositoryFullName, buildMode: a.buildMode, dockerfilePath: a.dockerfilePath, imageRepository: a.imageRepository, rootDirectory: a.rootDirectory, installCommand: a.installCommand, buildCommand: a.buildCommand, startCommand: a.startCommand, port: a.port, healthPath: a.healthPath, previewsEnabled: a.previewsEnabled, previewServerId: a.previewServerId ?? undefined, secretNames: a.secretNames };
}

const SOURCE_LABEL: Record<NonNullable<MatrixCell["source"]>, string> = { environment: "Environment", shared: "Shared variable", app_all: "App, all environments", app_env: "App, this environment", secret: "V19 secret" };
const NEXT_LABEL: Record<NonNullable<MatrixCell["next"]>, string> = { added: "New on next deploy", changed: "Changes on next deploy", removed: "Gone on next deploy" };

/** One table: every variable a deploy hands the app, per environment, where it comes from, and what the next deploy changes. */
function VariableMatrixView({ matrix, focus, onFocused, canCopy, onCopy, onDeploy, busy }: { matrix: VariableMatrix; focus: string | null; onFocused: () => void; canCopy: boolean; onCopy?: CopyVariable; onDeploy?: (environmentId: string) => void; busy: boolean }) {
  const [copying, setCopying] = useState<string | null>(null);
  const rowRef = useRef<HTMLTableRowElement | null>(null);
  const [flash, setFlash] = useState<string | null>(focus);
  useEffect(() => {
    if (!focus) return;
    setFlash(focus);
    rowRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    onFocused();
    const t = setTimeout(() => setFlash(null), 6000);
    return () => clearTimeout(t);
  }, [focus, onFocused]);
  const missingEverywhere = flash && !matrix.rows.some((r) => r.key === flash) ? flash : null;
  const envs = matrix.environments;
  return (
    <Section title="What each environment gets" note={<>Every variable a deploy hands the app, by environment: where the value comes from and what the next deploy changes compared with the version running now. Secret values are never shown. Edit environment variables under <Link className="underline" href="/control/variables">Variables &amp; secrets</Link>, app variables below.</>}>
      {missingEverywhere && <p className="hosting-matrix-note hosting-matrix-note-focus mb-3 text-sm">{missingEverywhere} isn&apos;t set in any environment yet. Add it under <Link className="underline" href="/control/variables">Variables &amp; secrets</Link>, as an app variable below, or as a secret above.</p>}
      {(matrix.gapNotes.length > 0 || matrix.pendingNotes.length > 0) && (
        <ul className="mb-3 space-y-1">
          {matrix.gapNotes.map((n) => <li key={n} className="hosting-matrix-note text-sm">{n}</li>)}
          {matrix.pendingNotes.map((p) => (
            <li key={p.environmentId} className="hosting-matrix-note flex flex-wrap items-center gap-3 text-sm">
              <span>{p.text}</span>
              {onDeploy && <button type="button" className="hosting-btn ml-auto text-xs" disabled={busy} onClick={() => onDeploy(p.environmentId)}>Deploy to apply</button>}
            </li>
          ))}
        </ul>
      )}
      {matrix.rows.length === 0 ? <p className="text-sm text-zinc-500">No variables yet. V19 always sets PORT and the V19_* variables itself.</p> : (
        <div className="overflow-x-auto">
          <table className="hosting-matrix">
            <thead><tr><th scope="col">Variable</th>{envs.map((e) => <th key={e.environmentId} scope="col">{e.environmentName}{e.runningKnown ? null : <span className="block text-[12px] font-normal text-zinc-500">Running version unknown</span>}</th>)}</tr></thead>
            <tbody>
              {matrix.rows.map((r) => (
                <tr key={r.key} ref={flash === r.key ? rowRef : undefined} className={flash === r.key ? "hosting-matrix-focus" : undefined}>
                  <th scope="row" className="hosting-mono">{r.key}</th>
                  {envs.map((e) => {
                    const c = r.cells[e.environmentId];
                    const gap = r.missingIn.includes(e.environmentId);
                    return (
                      <td key={e.environmentId} className={gap ? "hosting-matrix-gap" : undefined}>
                        {c.source === null ? (() => {
                          const from = gap && canCopy && onCopy ? copySource(matrix, r.key, e.environmentId) : null;
                          const id = `${r.key}:${e.environmentId}`;
                          return (
                            <>
                              <span className="block text-zinc-500">{gap ? "Not set" : "—"}</span>
                              {from && (
                                <div className="mt-1"><button type="button" className="hosting-btn text-xs" title={`Sets ${r.key} for ${e.environmentName} to ${from.value}`} disabled={busy || copying !== null}
                                  onClick={async () => { setCopying(id); await onCopy!(r.key, e.environmentId, from.value, from.environmentName); setCopying(null); }}>
                                  {copying === id ? "Saving…" : `Use ${from.environmentName}'s value`}
                                </button></div>
                              )}
                            </>
                          );
                        })() : (
                          <>
                            {c.source === "secret" ? <span className="text-zinc-300">Secret · value hidden</span> : <span className="hosting-mono block max-w-[16rem] truncate text-zinc-100" title={c.value ?? ""}>{c.value === "" ? <span className="text-zinc-500">(empty)</span> : c.value}</span>}
                            <span className="block text-[12px] text-zinc-500">{SOURCE_LABEL[c.source]}{c.overrides ? ` · wins over ${SOURCE_LABEL[c.overrides].toLowerCase()}` : ""}</span>
                          </>
                        )}
                        {c.next && <span className={`hosting-matrix-next hosting-matrix-next-${c.next}`}>{NEXT_LABEL[c.next]}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

type CopyVariable = (key: string, environmentId: string, value: string, from: string) => Promise<boolean>;

function Environment({ data, busy, save, extra, focusVariable = null, onFocused = () => {}, canCopy = false, onCopy, onDeploy }: { data: Detail; busy: boolean; save: Save; extra?: ReactNode; focusVariable?: string | null; onFocused?: () => void; canCopy?: boolean; onCopy?: CopyVariable; onDeploy?: (environmentId: string) => void }) {
  const [picked, setPicked] = useState<string[]>(data.app.secretNames);
  const changed = picked.slice().sort().join() !== data.app.secretNames.slice().sort().join();
  const envKey = (n: string) => { const k = n.toUpperCase().replace(/[^A-Z0-9_]/g, "_"); return /^[0-9]/.test(k) ? `_${k}` : k; };
  return (
    <div className="space-y-4">
      {data.variableMatrix && <VariableMatrixView matrix={data.variableMatrix} focus={focusVariable} onFocused={onFocused} canCopy={canCopy && data.canEdit} onCopy={onCopy} onDeploy={data.canEdit ? onDeploy : undefined} busy={busy} />}
      <Section title="Secrets" note="Pick which of the workspace's V19 secrets this app receives. Each becomes an environment variable (db-password → DB_PASSWORD), decrypted only on the way to your server, for environments the secret belongs to. Previews never get secrets.">
        {data.availableSecrets.length === 0 ? <p className="text-sm text-zinc-400">No secrets in this workspace yet. Add them under <Link className="underline" href="/control/variables">Variables &amp; secrets</Link>.</p> : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {data.availableSecrets.map((name) => (
              <li key={name}><label className="hosting-raised flex items-center gap-2 px-3 py-2 text-sm"><input type="checkbox" disabled={!data.canEdit} checked={picked.includes(name)} onChange={(e) => setPicked(e.target.checked ? [...picked, name] : picked.filter((x) => x !== name))} /><span className="hosting-mono text-zinc-100">{name}</span><span className="hosting-mono ml-auto text-[12px] text-zinc-500">{envKey(name)}</span></label></li>
            ))}
          </ul>
        )}
        {data.canEdit && changed && <button type="button" className="hosting-btn hosting-btn-primary mt-4" disabled={busy} onClick={() => void save(appPayload(data.app, { secretNames: picked }), "Secrets saved. They apply from the next deploy.")}>Save secrets</button>}
      </Section>
      {extra}
    </div>
  );
}

function MetricsTab({ data }: { data: Detail }) {
  const slotEnv = useMemo(() => new Map(data.environments.map((e) => [e.slot, e.environmentName])), [data.environments]);
  if (data.metrics.every((m) => m.points.length === 0)) return <p className="cockpit-empty-line">No samples yet. Servers report load every minute; the last 6 hours show here.</p>;
  return (
    <div className="space-y-4">
      {data.metrics.map((m) => {
        const l = m.latest;
        const mem = l && l.memoryTotalMb ? (l.memoryUsedMb / l.memoryTotalMb) * 100 : 0;
        const disk = l && l.diskTotalMb ? (l.diskUsedMb / l.diskTotalMb) * 100 : 0;
        return (
          <Section key={m.serverId} title={`Server ${m.serverName}`} note="Last 6 hours, one sample a minute.">
            <div className="grid gap-4 sm:grid-cols-3">
              <div><p className="hosting-eyebrow">CPU</p><p className="hosting-kpi">{l ? Math.round(l.cpuPercent) : 0}%</p><Sparkline values={m.points.map((p) => p.cpuPercent)} max={100} label="Server CPU" /></div>
              <div><p className="hosting-eyebrow">Memory</p><p className="hosting-kpi">{Math.round(mem)}%</p><Sparkline values={m.points.map((p) => p.memoryPercent)} max={100} label="Server memory" /></div>
              <div><p className="hosting-eyebrow">Disk</p><p className="hosting-kpi">{Math.round(disk)}%</p><div className="mt-3"><Meter percent={disk} label="Disk used" /></div></div>
            </div>
            {m.apps.length > 0 && (
              <ul className="mt-6 grid gap-4 border-t border-white/[0.07] pt-4 sm:grid-cols-2">
                {m.apps.map((a) => {
                  const cpu = a.points.map((p) => p.cpuPercent ?? 0); const memSeries = a.points.map((p) => p.memoryMb ?? 0);
                  return (
                    <li key={a.slot} className="hosting-raised p-3">
                      <p className="text-sm text-zinc-100">{slotEnv.get(a.slot) ?? (a.slot.includes("-pr-") ? `Preview ${a.slot.split("-pr-")[1]}` : a.slot)} <span className="hosting-mono text-xs text-zinc-500">{a.slot}</span></p>
                      <div className="mt-2 grid grid-cols-2 gap-3">
                        <div><p className="text-[12px] text-zinc-400">CPU {Math.round(cpu[cpu.length - 1] ?? 0)}%</p><Sparkline values={cpu} label={`${a.slot} CPU`} /></div>
                        <div><p className="text-[12px] text-zinc-400">Memory {Math.round(memSeries[memSeries.length - 1] ?? 0)} MB</p><Sparkline values={memSeries} label={`${a.slot} memory`} /></div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        );
      })}
    </div>
  );
}

function Settings({ data, servers, busy, save, automation, onDeleted, onNotice, focusField, onFocused }: { data: Detail; servers: OverviewServer[]; busy: boolean; save: Save; automation?: ReactNode; onDeleted: () => void; onNotice: (text: string) => void; focusField?: string | null; onFocused?: () => void }) {
  const [form, setForm] = useState(data.app);
  const buildForm = useRef<HTMLFormElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // Arriving from a failed deploy's fix: bring that field into view, focus it and mark it briefly.
  useEffect(() => {
    if (!focusField || !buildForm.current) return;
    const label = root.current?.querySelector<HTMLElement>(`[data-fix~="${focusField}"]`) ?? buildForm.current;
    label.scrollIntoView({ block: "center", behavior: "smooth" });
    label.querySelector<HTMLInputElement>("input, select")?.focus({ preventScroll: true });
    label.classList.add("hosting-field-flash");
    setTimeout(() => label.classList.remove("hosting-field-flash"), 1300);
    onFocused?.();
  }, [focusField, onFocused]);
  const [placeEnv, setPlaceEnv] = useState("");
  const [chosenServer, setPlaceServer] = useState("");
  const placeServer = chosenServer || servers[0]?.id || "";
  const placed = new Set(data.environments.map((e) => e.environmentId));
  const unplaced = data.allEnvironments.filter((e) => !placed.has(e.id));
  if (!data.canEdit) return <p className="text-sm text-zinc-400">Only workspace owners and admins can change an app&apos;s settings.</p>;
  return (
    <div ref={root} className="space-y-4">
      <Section title="Build and run" note="Changes apply from the next deploy. The repository and short name stay fixed.">
        <form ref={buildForm} className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save(appPayload(data.app, { ...form, ...autoBuildPayload({ rootDirectory: form.rootDirectory, installCommand: form.installCommand ?? "", buildCommand: form.buildCommand ?? "", startCommand: form.startCommand ?? "" }), port: Number(form.port) }), "Settings saved. They apply from the next deploy."); }}>
          <label className="hosting-field">Name<input className="hosting-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="hosting-field">Build<select className="hosting-input" value={form.buildMode} onChange={(e) => setForm({ ...form, buildMode: e.target.value })}><option value="auto">Automatic (detect the framework)</option><option value="dockerfile">Build from Dockerfile on the server</option><option value="image">Run an image CI built</option></select></label>
          {form.buildMode === "auto"
            ? <div className="sm:col-span-2"><AutoBuildFields value={{ rootDirectory: form.rootDirectory, installCommand: form.installCommand ?? "", buildCommand: form.buildCommand ?? "", startCommand: form.startCommand ?? "" }} onChange={(v) => setForm({ ...form, ...v })} /></div>
            : form.buildMode === "dockerfile"
            ? <label className="hosting-field" data-fix="dockerfile build root">Dockerfile path<input className="hosting-input hosting-mono" value={form.dockerfilePath} onChange={(e) => setForm({ ...form, dockerfilePath: e.target.value })} /></label>
            : <label className="hosting-field" data-fix="image build">Image repository<input className="hosting-input hosting-mono" value={form.imageRepository} onChange={(e) => setForm({ ...form, imageRepository: e.target.value })} placeholder="ghcr.io/acme/web" /></label>}
          <label className="hosting-field" data-fix="port">Port<input className="hosting-input" inputMode="numeric" value={String(form.port)} onChange={(e) => setForm({ ...form, port: Number(e.target.value) || 0 })} /></label>
          <label className="hosting-field" data-fix="health">Health check path<input className="hosting-input hosting-mono" value={form.healthPath} onChange={(e) => setForm({ ...form, healthPath: e.target.value })} /></label>
          <label className="hosting-field">Previews run on<select className="hosting-input" value={form.previewServerId ?? ""} onChange={(e) => setForm({ ...form, previewServerId: e.target.value || null })}>{servers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="flex items-center gap-2 text-sm text-zinc-200 sm:col-span-2"><input type="checkbox" checked={form.previewsEnabled} onChange={(e) => setForm({ ...form, previewsEnabled: e.target.checked })} />Open a preview for every pull request</label>
          <button type="submit" disabled={busy} className="hosting-btn hosting-btn-primary justify-self-start">Save settings</button>
        </form>
      </Section>

      {data.app.buildMode !== "image" && (
        <Section title="Build cache" note="Builds reuse what earlier builds of the same environment made: unchanged steps, installed dependencies and, for Next.js, the framework's compile cache. Each deployment shows what its build reused.">
          <ClearBuildCache appId={data.app.id} onDone={onNotice} />
        </Section>
      )}

      {automation}

      <Section title="Environments" note="Where this app runs. Removing it from an environment stops the server routing that environment's domains to it.">
        <ul className="divide-y divide-white/[0.07]">
          {data.environments.map((env) => {
            const h = SERVER_HEALTH[env.server?.health ?? "revoked"] ?? SERVER_HEALTH.revoked;
            return (
              <li key={env.targetId} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <span className="text-zinc-100">{env.environmentName}</span>
                <span className="flex items-center gap-1.5 text-xs text-zinc-400"><StatusDot tone={h.tone} />{env.server?.name ?? "removed server"}</span>
                <button type="button" disabled={busy} className="hosting-btn hosting-btn-quiet ml-auto text-xs" onClick={() => { if (window.confirm(`Stop running ${data.app.name} in ${env.environmentName}?`)) void save({ action: "unplace_app", appId: data.app.id, targetId: env.targetId }, `Removed from ${env.environmentName}.`); }}>Remove</button>
              </li>
            );
          })}
        </ul>
        {unplaced.length > 0 && servers.length > 0 && (
          <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void save({ action: "place_app", appId: data.app.id, environmentId: placeEnv, serverId: placeServer, domains: [] }, "Added. Deploy to it from the pipeline above."); }}>
            <label className="hosting-field">Add environment<select className="hosting-input" value={placeEnv} onChange={(e) => setPlaceEnv(e.target.value)} required><option value="">Choose…</option>{unplaced.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
            <label className="hosting-field">On server<select className="hosting-input" value={placeServer} onChange={(e) => setPlaceServer(e.target.value)}>{servers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <button type="submit" className="hosting-btn" disabled={busy || !placeEnv || !placeServer}>Add</button>
          </form>
        )}
      </Section>

      <Section title="Delete app" note="Stops routing every environment and preview of this app. Deployment history and audit records stay.">
        <button type="button" className="hosting-btn hosting-btn-danger" disabled={busy} onClick={async () => { if (window.prompt(`Type ${data.app.slug} to delete this app.`) === data.app.slug && await save({ action: "delete_app", appId: data.app.id }, "Deleted.")) onDeleted(); }}>Delete {data.app.name}</button>
      </Section>
    </div>
  );
}

/** Going back, confirmed in place: from what serves now to what will, how old each is, and what still applies. */
function RollbackConfirm({ appId, to, from, envName, busy, error, onConfirm, onCancel }: { appId: string; to: Rollout; from: Rollout | null; envName: string; busy: boolean; error: string | null; onConfirm: (restore: string[]) => void; onCancel: () => void }) {
  const [restore, setRestore] = useState<string[]>([]);
  return (
    <div className="hosting-undo" role="group" aria-label={`Roll ${envName} back to ${shortSha(to.commitSha)}`}>
      <p className="hosting-undo-swap">
        {from ? <span><span className="hosting-mono">{shortSha(from.commitSha)}</span><span className="hosting-undo-when">now · {timeAgo(from.finishedAt ?? from.createdAt)}</span></span> : <span className="text-zinc-400">nothing</span>}
        <span aria-hidden className="hosting-undo-arrow">→</span>
        <span><span className="hosting-mono text-zinc-50">{shortSha(to.commitSha)}</span><span className="hosting-undo-when">{to.branch ? `${to.branch} · ` : ""}{timeAgo(to.createdAt)}</span></span>
      </p>
      {from && from.id !== to.id && <RollbackChanges appId={appId} toId={to.id} fromId={from.id} />}
      <p className="mt-2 text-xs text-zinc-400">The exact image of that deploy runs again; nothing is rebuilt. {from ? `${shortSha(from.commitSha)} keeps serving until it passes the health check. ` : ""}{envName}&apos;s approval and change-ticket rules still apply.</p>
      {to.executionId && <RollbackConfigNote executionId={to.executionId} onChoice={setRestore} />}
      {error && <p className="mt-2 text-xs text-red-200" role="alert">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-1">
        <button type="button" className="hosting-btn hosting-btn-primary text-xs" disabled={busy} autoFocus onClick={() => onConfirm(restore)}>{busy ? "Starting…" : `Roll back ${envName}${restore.length ? ` and restore ${restore.length}` : ""}`}</button>
        <button type="button" className="hosting-btn text-xs" disabled={busy} onClick={onCancel}>Keep {from ? shortSha(from.commitSha) : "as is"}</button>
      </div>
    </div>
  );
}
