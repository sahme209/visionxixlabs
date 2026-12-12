/**
 * The Deployments tab's Deploy area: every deployment starts here. Pick an environment, check
 * readiness, then dispatch, request approval or use the audited emergency bypass; follow each
 * environment's latest deployment (refresh, retry, cancel, roll back); roll a release out across
 * tenant rings; and decide or follow deploy approvals. Environments, variables, approvals, change
 * windows and targets are configured in Settings → Environments. Secrets shows V19 Secrets' versions, rotation
 * and which workloads still run an old value (values are set in the cockpit).
 */
import { Notice } from "../Notice";
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { balancedColumns } from "../../../../lib/cockpit/balancedColumns";
import { PageTabPanel, PageTabs } from "../PageTabs";
import { DEPLOY_CHANGE_EVENT, DEPLOY_ENVIRONMENT_EVENT, DEPLOY_SECTION_EVENT, matchEnvironment, openCalendarToBook, takePendingDeployChange, takePendingDeployEnvironment, type DeployChangeTarget, type DeploySection } from "../../lib/deploymentEvents";
import { readRememberedTab, writeRememberedTab } from "../../lib/rememberedTab";
import { desktopClient, type DeploymentExecution, type GuardEnvironmentView, type VerifiedDesktopIdentity } from "../../lib/desktopClient";
import { plainError } from "../../lib/errorMessages";
import { viewerRestriction } from "../../lib/viewerAccess";
import { activeFreezeLabel, authorityFor, DeployGroup, type EnvironmentListItem } from "./deployShared";
import { EnvironmentDeployPanel, EnvironmentDeployStatus } from "./EnvironmentDeployPanel";
import { slotLineFor } from "../../../../lib/deployCalendar/calendarNow";
import { guardStanding } from "../../../../lib/guard/guardStanding";
import type { CalendarEnvironment, CalendarSlot } from "../../../../lib/deployCalendar/calendarKernel";
import { FanOutPanel } from "./FanOutPanel";
import { DeployApprovalsPanel } from "./DeployApprovalsPanel";
import { SecretsPanel } from "./SecretsPanel";

const DEPLOY_SECTION_KEY = "v19.deployments.deploy-section";

const TIER_WORD: Record<string, string> = { dev: "Development", test: "Test", staging: "Staging", stage: "Staging", prod: "Production" };

export function DeployLauncher({ identity, now: fixedNow, active = true, onOpenEnvironments, approvalsWaiting }: { identity: VerifiedDesktopIdentity; now?: Date; active?: boolean; /** Opens Settings → Environments. */ onOpenEnvironments?: () => void; /** Approvals waiting on this person, shown on the Approvals sub-tab. */ approvalsWaiting?: number }) {
  // One job at a time: start a deploy, decide approvals, or roll out by ring. No long scroll through all three.
  const sectionsId = useId();
  const [section, setSectionState] = useState<DeploySection>(() => readRememberedTab<DeploySection>(DEPLOY_SECTION_KEY, ["deploy", "approvals", "rings", "secrets"], "deploy"));
  const setSection = useCallback((next: DeploySection) => { setSectionState(next); writeRememberedTab(DEPLOY_SECTION_KEY, next); }, []);
  useEffect(() => {
    const open = (event: Event) => { const next = (event as CustomEvent<DeploySection>).detail; if (next === "deploy" || next === "approvals" || next === "rings" || next === "secrets") setSection(next); };
    window.addEventListener(DEPLOY_SECTION_EVENT, open);
    return () => window.removeEventListener(DEPLOY_SECTION_EVENT, open);
  }, [setSection]);
  const [environments, setEnvironments] = useState<EnvironmentListItem[] | null>(null);
  const [executions, setExecutions] = useState<DeploymentExecution[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>("");
  const [refreshKey, setRefreshKey] = useState(0);
  // Deploy in window (Deployments → Calendar): select the change's environment and link the request.
  const [changeTarget, setChangeTarget] = useState<DeployChangeTarget | null>(null);
  useEffect(() => {
    const take = (detail: DeployChangeTarget | null | undefined) => { if (detail?.requestId || detail?.changeTicket) { setSection("deploy"); setChangeTarget(detail); } };
    take(takePendingDeployChange());
    const open = () => take(takePendingDeployChange());
    window.addEventListener(DEPLOY_CHANGE_EVENT, open);
    return () => window.removeEventListener(DEPLOY_CHANGE_EVENT, open);
  }, [setSection]);
  // "Deploy now" on your open slot (Deployments → Calendar): open Deploy with that environment selected.
  useEffect(() => {
    const take = (id: string | null) => { if (id) { setSection("deploy"); setSelectedId(id); } };
    take(takePendingDeployEnvironment());
    const open = () => take(takePendingDeployEnvironment());
    window.addEventListener(DEPLOY_ENVIRONMENT_EVENT, open);
    return () => window.removeEventListener(DEPLOY_ENVIRONMENT_EVENT, open);
  }, [setSection]);
  // Who holds each environment's slot on the deploy calendar. Only an environment that needs a booked
  // slot (slot-gate:on) refuses a deploy without one; the server decides, this line says it first.
  const [calendar, setCalendar] = useState<{ slots: CalendarSlot[]; meId: string; environments?: CalendarEnvironment[] } | null>(null);
  // The production guard on each production environment (set in the cockpit). Unreadable: no line, the deploy check still says it.
  const [guard, setGuard] = useState<GuardEnvironmentView[] | null>(null);
  const changeEnvironment = changeTarget && environments ? matchEnvironment(environments.filter((e) => !e.archivedTenant), changeTarget.environment) : undefined;
  useEffect(() => { if (changeEnvironment) setSelectedId(changeEnvironment.id); }, [changeEnvironment]);
  const load = useCallback(() => {
    void Promise.resolve().then(() => desktopClient.listEnvironments()).then((r) => {
      if (r.ok) { setEnvironments(r.data.environments); setError(null); setSelectedId((current) => current || r.data.environments.find((e) => !(e as EnvironmentListItem).archivedTenant)?.id || ""); }
      else setError(plainError(r.error, "Environments couldn't be loaded. Try again shortly."));
    }, () => setError("Environments couldn't be loaded. Try again shortly."));
    void Promise.resolve().then(() => desktopClient.deployCalendar()).then((r) => { if (r.ok) setCalendar({ slots: r.data.slots, meId: r.data.meId, environments: r.data.environments }); }, () => undefined);
    void Promise.resolve().then(() => desktopClient.getGuard()).then((r) => setGuard(r.ok ? r.data.environments : null), () => setGuard(null));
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
  const shown: DeploySection = section === "rings" && live.length === 0 ? "deploy" : section;
  const selected = live.find((e) => e.id === selectedId) ?? null;
  const canDeploy = authorityFor(identity).canDeploy;
  const slotRequired = (environmentId: string) => Boolean(calendar?.environments?.find((c) => c.id === environmentId)?.slotRequired);
  const slotLine = selected && calendar ? slotLineFor({ environmentId: selected.id, slots: calendar.slots, meId: calendar.meId, now, required: slotRequired(selected.id) }) : null;
  const guardFor = (environmentId: string) => { const row = guard?.find((g) => g.environmentId === environmentId); return row ? guardStanding(row) : null; };
  const guardLine = selected ? guardFor(selected.id) : null;
  const slotTag = (environmentId: string) => {
    const required = slotRequired(environmentId);
    const line = calendar ? slotLineFor({ environmentId, slots: calendar.slots, meId: calendar.meId, now, required }) : null;
    return line?.tone === "running" ? "Your slot" : required ? "Slot needed" : line?.tone === "attention" ? "Booked" : null;
  };
  const blockedReason = canDeploy ? undefined : viewerRestriction(identity.role, "deploy") ?? "Your role can't start deployments. An owner, admin or someone with deploy rights can.";
  return (
    <section aria-label="Deploy" className="space-y-4">
      <div className="studio-section-head">
        <PageTabs idPrefix={sectionsId} label="Deploy sections" className="studio-sub-tabs" current={shown} onChange={setSection} tabs={[
          { id: "deploy", label: "Deploy to an environment", hint: "Pick an environment, check readiness and deploy" },
          { id: "approvals", label: "Approvals", count: approvalsWaiting || undefined, countLabel: approvalsWaiting ? `${approvalsWaiting} waiting on you` : undefined, hint: "Deploy and agent approvals waiting on you, and your own requests" },
          ...(live.length > 0 ? [{ id: "rings" as const, label: "Roll out by ring", hint: "Roll one release across tenant rings, one ring at a time" }] : []),
          { id: "secrets", label: "Secrets", hint: "Secret versions, rotation, and which workloads still run an old value" },
        ]} />
        <p className="text-xs text-zinc-500">Environments, approval rules and change windows are set in {onOpenEnvironments ? <button type="button" className="underline decoration-white/20 underline-offset-2 hover:text-zinc-300" onClick={onOpenEnvironments}>Settings → Environments</button> : "Settings → Environments"}.</p>
      </div>
      {error && <Notice onRetry={load}>{error}</Notice>}
      <PageTabPanel tabsPrefix={sectionsId} id="deploy" current={shown} className="space-y-4">
        {changeTarget && environments !== null && (
          <div role="status" className="studio-deploy-change flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/4 px-4 py-3 text-[12px] text-zinc-300">
            <p><span className="text-zinc-500">{changeTarget.changeTicket ? <>Change ticket <span className="font-mono">{changeTarget.changeTicket}</span>:</> : "Change request:"}</span> {changeTarget.requestTitle}. {changeEnvironment
              ? <>Deploying to <b className="font-medium text-white">{changeEnvironment.name}</b>, {changeTarget.changeTicket ? "under the ticket" : "linked to the request"}. Check readiness, then dispatch.</>
              : changeTarget.environment
                ? <>Its environment “{changeTarget.environment}” isn't one of your environments. Pick one below.</>
                : <>It has no environment set. Pick one below.</>}</p>
            <button type="button" className="btn-secondary" onClick={() => setChangeTarget(null)}>Clear</button>
          </div>
        )}
        <DeployGroup label="Environments">
          {environments === null && !error && <p role="status" className="craft-loading px-4 py-3">Loading environments…</p>}
          {environments !== null && live.length === 0 && <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><p className="text-[12px] text-zinc-500">No environments yet. Create development, staging and production first, then deploy here.</p>{onOpenEnvironments && <button type="button" className="btn-secondary" onClick={onOpenEnvironments}>Create environments</button>}</div>}
          {live.length > 0 && (
            <div role="radiogroup" aria-label="Environment to deploy to" className="release-path" style={{ "--cols": balancedColumns(live.length, 6), "--cols-mid": balancedColumns(live.length, 5) } as CSSProperties}>
              {live.map((e, index) => {
                const frozen = activeFreezeLabel(e.changeWindowRule ?? null, now);
                const tier = TIER_WORD[e.tier.toLowerCase()] ?? e.tier;
                return (
                  <button key={e.id} type="button" role="radio" aria-checked={e.id === selectedId} onClick={() => setSelectedId(e.id)} className="release-path-gate" data-row-start={index % balancedColumns(live.length, 6) === 0 ? "" : undefined} data-row-start-mid={index % balancedColumns(live.length, 5) === 0 ? "" : undefined} data-state={frozen ? "frozen" : e.hasApprovalPolicy ? "guarded" : "open"}>
                    <span className="release-path-tier">{tier.toLowerCase() === e.name.trim().toLowerCase() ? e.tier : tier}{frozen && <span className="release-path-frozen">{frozen}</span>}{!frozen && slotTag(e.id) && <span className="release-path-frozen" data-slot="">{slotTag(e.id)}</span>}{!frozen && !slotTag(e.id) && guardFor(e.id)?.tag && <span className="release-path-frozen" data-guard={guardFor(e.id)!.tone}>{guardFor(e.id)!.tag}</span>}</span>
                    <span className="release-path-name">{e.name}</span>
                    <span className="release-path-rule"><i aria-hidden="true" />{e.hasApprovalPolicy ? "Approval asked before deploying" : "No approval asked"}</span>
                  </button>);
              })}
            </div>
          )}
        </DeployGroup>
        {selected && (
          <DeployGroup label={`Deploy to ${selected.name}`}>
            {guardLine && <p data-testid="deploy-guard-line" data-tone={guardLine.tone === "holding" ? "attention" : guardLine.tone === "clear" ? "guarded" : undefined} className="deploy-slot-line mx-4 mt-3">{guardLine.text}</p>}
            {slotLine && <p data-testid="deploy-slot-line" data-tone={slotLine.tone} className="deploy-slot-line mx-4 mt-3">{slotLine.text}{slotLine.action === "book" && <button type="button" className="btn-primary btn-sm deploy-slot-book" onClick={() => openCalendarToBook(selected.id)}>Book a slot</button>}</p>}
            <div className="px-4 pt-3"><EnvironmentDeployStatus environmentId={selected.id} executions={executions} onChanged={changed} canDeploy={canDeploy} /></div>
            <EnvironmentDeployPanel key={selected.id} environment={selected} environments={live} identity={identity} executions={executions} onDeployed={changed} linkReleaseRequestId={changeTarget?.requestId && changeEnvironment?.id === selected.id ? changeTarget.requestId : undefined} prefillChangeTicket={changeTarget?.changeTicket && changeEnvironment?.id === selected.id ? changeTarget.changeTicket : undefined} />
          </DeployGroup>
        )}
      </PageTabPanel>
      <PageTabPanel tabsPrefix={sectionsId} id="approvals" current={shown}>
        <DeployApprovalsPanel environments={environments ?? []} refreshKey={refreshKey} />
      </PageTabPanel>
      <PageTabPanel tabsPrefix={sectionsId} id="secrets" current={shown}>
        <SecretsPanel active={active && shown === "secrets"} />
      </PageTabPanel>
      {live.length > 0 && <PageTabPanel tabsPrefix={sectionsId} id="rings" current={shown}>
        <FanOutPanel environments={environments ?? []} onDeployed={changed} blockedReason={blockedReason} />
      </PageTabPanel>}
    </section>
  );
}
