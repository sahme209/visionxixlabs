import {ReadableTime} from "../components/ReadableTime";
import { SkeletonRows } from "../components/SkeletonRows";
import { StatusBadge, StatusIconChip, releaseRequestTone, type StatusShape, type StatusTone } from "../components/StatusBadge";

/** Recorded audit outcomes only; unknown keeps the neutral history glyph. */
function auditOutcomeTone(outcome: string): {tone: StatusTone; shape: StatusShape} | null {
  if (outcome === "ok") return {tone: "green", shape: "success"};
  if (outcome === "rejected" || outcome === "error") return {tone: "red", shape: "failure"};
  if (outcome === "skipped") return {tone: "neutral", shape: "dot"};
  return null;
}
/** The audit outcome in words: "Done", "Refused", never a raw "ok". */
export function auditOutcomeWords(outcome: string): string {
  const words: Record<string, string> = { ok: "Done", rejected: "Refused", error: "Failed", skipped: "Skipped", unknown: "Outcome not recorded" };
  return words[outcome] ?? (outcome ? outcome.charAt(0).toUpperCase() + outcome.slice(1).replaceAll("_", " ") : "Outcome not recorded");
}
import { ArrowRight, Box, ChevronRight, FileText, GitBranch, History, Layers, ListChecks, Play, ShieldCheck, Sparkles, SquareStack, Users } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { z } from "zod";
import { HOME_DRAFT_MAX_LENGTH, type HomePlanningContext, type HomePlanningIntent } from "../lib/agentDraftRequest";
import { desktopClient, type DeploymentOutcomeSummaryDto } from "../lib/desktopClient";
import { HomePlanRunner } from "../components/home/HomePlanRunner";
import { environmentCandidates, environmentMentioned, goalFromText, repositoryFromText, sourceFromText, type PlanTarget } from "../lib/homePlan";
import { MemberStartCard } from "../components/home/MemberStartCard";
import { SetupChecklist, type SetupDestination } from "../components/home/SetupChecklist";
import { FirstReceipt } from "../components/home/FirstReceipt";
import { WorkspaceUseCard } from "../components/home/WorkspaceUseCard";
import { AnimatedNumber } from "../components/motion/AnimatedNumber";
import { motion } from "framer-motion";
import { useAllowMotion } from "../components/motion/useAllowMotion";
import { changeWindowState, formatCountdown } from "../../../lib/releaseops/changeWindowState";
import { humanizeDeploymentActivity } from "../../../lib/releaseops/deploymentActivityWording";
import { personDisplayName } from "../../../lib/identity/personDisplayName";
import { releaseJourney } from "../../../lib/customerJourney/journey";
import { orderActionFirst, releaseRequestStage } from "../../../lib/ui/actionFirst";
import { sentenceCase } from "../lib/releaseLabels";

export interface SavedReleaseLink {
  id: string;
  version: number;
}

interface RecentRelease extends SavedReleaseLink {
  title: string;
  status: string;
  updatedAt: string;
  environment: string | null;
  window?: {startUtc: string; endUtc: string; displayTimeZone: string} | null;
  nextAction?: string;
}

type ReleaseCounts = Record<"loaded" | "draft" | "submitted" | "closed", number>;

interface WelcomeViewProps {
  active?: boolean;
  returnActivity?: SavedReleaseLink;
  onBuild: () => void;
  onBot: () => void;
  onAutomate: () => void;
  onDeploy: () => void;
  /** Opens Tickets → Change requests (the planned-release list). Falls back to onDeploy. */
  onOpenChangeRequests?: () => void;
  onOpenSavedRelease: (release: SavedReleaseLink) => void;
  releaseOwner: string;
  plannerDrafts?: Partial<Record<HomePlanningIntent, string>>;
  onEditPlannerDraft?: (intent: HomePlanningIntent, draft: string) => void;
  onReviewPlan?: (intent: HomePlanningIntent, draft: string, context?: HomePlanningContext) => void;
  contextAccess?: {repositories: boolean};
  displayName?: string;
  releaseConfig: typeof desktopClient.config;
  /** Workspace id; keys the first-run checklist. */
  workspace?: string;
  onOpenSetup?: (destination: SetupDestination) => void;
  /** Ask once whether this workspace is for a company or personal use (owners/admins, no name yet). */
  askWorkspaceUse?: boolean;
  /** Set for a viewer: the planner's Ship a change and Roll back modes stay disabled with this reason. */
  releasePlanBlockedReason?: string;
  /** Set when this person can't deploy or roll back: the plan's deploy and rollback steps show it. */
  deployBlockedReason?: string;
  /** Sends a plan's goal and progress to the Agent, which answers right away. */
  onHandOff?: (text: string, repository?: string) => void;
  /** The Gravity picture of what is waiting on this person; renders nothing when nothing is. */
  needsYouArea?: ReactNode;
}

const plannerModes = [
  { intent: "release", label: "Ship a change", placeholder: "Ship the checkout fix to production from main…", action: "Create plan", note: "Builds the steps first. Nothing runs until you press a step or Run the plan." },
  { intent: "rollback", label: "Roll back", placeholder: "Roll back payments-api in staging…", action: "Create plan", note: "Builds the steps first. Nothing runs until you press a step or Run the plan." },
  { intent: "issue", label: "Investigate", placeholder: "Why did last night's staging deploy fail?", action: "Ask the Agent", note: "The Agent investigates with read access. It changes nothing without your approval." },
  { intent: "ask", label: "Ask V19", placeholder: "What would you like to ask V19?", action: "Ask the Agent", note: "The Agent answers in the Agent tab." },
] as const;

const repositoriesSchema = z.object({
  repositories: z.array(z.object({fullName: z.string().min(1).max(240)})),
});
const environmentsSchema = z.object({
  environments: z.array(z.object({
    id: z.string().min(1), slug: z.string().min(1).max(32), name: z.string().min(1),
    tier: z.string().optional(), changeWindowRule: z.unknown().optional(),
  })).refine(rows => new Set(rows.map(row => row.id)).size === rows.length),
});
type EnvironmentOption = z.output<typeof environmentsSchema>["environments"][number];

const homeAuditLimit = 4;
const recentAuditSchema = z.object({
  events: z.array(z.object({
    id: z.string().min(1).max(240),
    summary: z.string().trim().min(1).max(2000),
    outcome: z.enum(["ok", "rejected", "error", "skipped", "unknown"]),
    createdAtIso: z.string().datetime(),
  })).max(homeAuditLimit).refine(events => new Set(events.map(event => event.id)).size === events.length),
});
type HomeAuditEvent = z.output<typeof recentAuditSchema>["events"][number];

function HomeReleaseAudit({config, active}: {config: typeof desktopClient.config; active: boolean}) {
  const [events, setEvents] = useState<HomeAuditEvent[] | null>();
  const revision = desktopClient.getContextRevision();
  useEffect(() => {
    if (!active || config !== desktopClient.config) return;
    let current = true;
    setEvents(undefined);
    void (async () => {
      let records: HomeAuditEvent[] | null = null;
      try {
        const result = await desktopClient.releaseAudit<unknown>({limit: homeAuditLimit});
        const parsed = result.ok ? recentAuditSchema.safeParse(result.data) : undefined;
        if (parsed?.success) records = parsed.data.events;
      } catch {
        // Activity is optional and has an independent unavailable state.
      }
      if (current && config === desktopClient.config && revision === desktopClient.getContextRevision()) setEvents(records);
    })();
    return () => {current = false;};
  }, [active, config, revision]);

  return <section className="studio-home-audit" aria-labelledby="home-release-audit" aria-describedby="home-release-audit-source">
    <div className="studio-home-activity-heading"><h2 id="home-release-audit">Activity feed</h2></div>
    <p id="home-release-audit-source" className="sr-only">Recorded release audit events</p>
    {events?.length ? <ul>{events.map(event => {
      const occurred = new Date(event.createdAtIso);
      const fullTimestamp = occurred.toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"});
      const timestamp = occurred.toDateString() === new Date().toDateString()
        ? occurred.toLocaleTimeString(undefined, {hour: "2-digit", minute: "2-digit", hourCycle: "h23"})
        : fullTimestamp;
      return <li key={event.id}>
        {(() => { const t = auditOutcomeTone(event.outcome); return t ? <StatusIconChip tone={t.tone} shape={t.shape} size={12}/> : <History aria-hidden size={15}/>; })()}
        <div><p>{humanizeDeploymentActivity(event.summary)}</p><small>{auditOutcomeWords(event.outcome)}</small></div>
        <ReadableTime dateTime={event.createdAtIso} fullText={fullTimestamp} displayText={timestamp}/>
      </li>;
    })}</ul> : <p className="studio-home-audit-caption" role="status">{
      events === undefined ? "Loading release audit events…" :
      events === null ? "Release audit events are unavailable." : "No release audit events were returned."
    }</p>}
  </section>;
}


/** Navigation only: never turn a launch choice into an AI or provider action. */
type WelcomeActions = Pick<WelcomeViewProps, "onBuild" | "onBot" | "onAutomate" | "onDeploy">;

export function WelcomeView(props: WelcomeActions | WelcomeViewProps) {
  return "releaseConfig" in props ? <StudioWelcomeView {...props}/> : <LaunchWelcomeView {...props}/>;
}

function LaunchWelcomeView({ onBuild, onBot, onAutomate, onDeploy }: WelcomeActions) {
  return <section aria-label="V19 welcome" className="axiom-home">
    <div className="axiom-home-content">
      <div className="home-introduction">
        <div className="home-introduction-copy">
          <p className="home-eyebrow">Your engineering workspace</p>
          <h1>Your next move,<br/><span>in focus.</span></h1>
          <p className="home-introduction-description">Research with Agent, work with your code, or prepare a release. Choose where to begin.</p>
          <button type="button" onClick={onBuild} className="home-primary-action">Open Agent <span aria-hidden="true">↗</span></button>
          <p className="home-primary-note">Code, context and a clear next step.</p>
        </div>
        <div className="home-landscape" aria-hidden="true">
          <img src="/images/axiom-painted-basin.webp" alt=""/>
          <div className="home-landscape-surface"><span>Space to think.</span><p>Room to<br/>build.</p><span>One considered step at a time.</span></div>
        </div>
      </div>
      <div className="home-destination-heading"><h2>Start with what matters.</h2><p>One workspace. Different ways forward.</p></div>
      <div className="home-destinations">
        <button type="button" onClick={onBot} className="home-destination"><span className="home-destination-top"><span aria-hidden="true">01</span><span aria-hidden="true">↗</span></span><span className="home-destination-title">Delegate a task</span><span className="home-destination-description">Give V19 a task; its saved answers live in Runbooks. App changes are reviewed before they run.</span></button>
        <button type="button" onClick={onDeploy} className="home-destination"><span className="home-destination-top"><span aria-hidden="true">02</span><span aria-hidden="true">↗</span></span><span className="home-destination-title">Plan a release</span><span className="home-destination-description">Bring scope, proposed actions and delivery evidence into one review.</span></button>
        <button type="button" onClick={onAutomate} className="home-destination"><span className="home-destination-top"><span aria-hidden="true">03</span><span aria-hidden="true">↗</span></span><span className="home-destination-title">Review operations</span><span className="home-destination-description">Monitor batches and prepare operations. Requires an Airflow connection.</span></button>
      </div>
      <p className="home-navigation-note">Opening a section does not execute a change. Your saved work stays in its workspace.</p>
    </div>
  </section>;
}

function StudioWelcomeView({ active = true, workspace, onOpenSetup, askWorkspaceUse, returnActivity, onBuild, onBot, onAutomate, onDeploy, onOpenChangeRequests, onOpenSavedRelease, releaseOwner, releaseConfig, displayName, plannerDrafts, onEditPlannerDraft, onReviewPlan, contextAccess, releasePlanBlockedReason, deployBlockedReason, onHandOff, needsYouArea }: WelcomeViewProps) {
  const [plannerIndex, setPlannerIndex] = useState(0);
  const mode = plannerModes[plannerIndex];
  const draft = plannerDrafts?.[mode.intent] ?? "";
  const buildsPlan = mode.intent === "release" || mode.intent === "rollback";
  const planBlocked = buildsPlan && releasePlanBlockedReason ? releasePlanBlockedReason : undefined;
  const [plan, setPlan] = useState<{ target: PlanTarget; changeWindowRule?: unknown; key: number }>();
  const [planNote, setPlanNote] = useState<string>();
  const [planning, setPlanning] = useState(false);
  const [openContext, setOpenContext] = useState<"repository" | "environment">();
  const contextPanel = useRef<HTMLDivElement>(null);
  const contextOpener = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (openContext) contextPanel.current?.focus();
  }, [openContext]);
  const [repositories, setRepositories] = useState<string[] | null>();
  const [environments, setEnvironments] = useState<EnvironmentOption[] | null>();
  const [repository, setRepository] = useState("");
  const [environmentId, setEnvironmentId] = useState("");
  const canLoadContext = !!contextAccess;
  const canLoadRepositories = !!contextAccess?.repositories;
  useEffect(() => {
    if (!active || !openContext || !canLoadContext || releaseConfig !== desktopClient.config) return;
    const revision = desktopClient.getContextRevision();
    let current = true;
    const ownsContext = () => current && releaseConfig === desktopClient.config && revision === desktopClient.getContextRevision();
    if (openContext === "repository" && canLoadRepositories) {
      setRepositories(undefined);
      void desktopClient.listGithubRepositories().then(result => {
        if (!ownsContext()) return;
        const parsed = result.ok ? repositoriesSchema.safeParse(result.data) : undefined;
        setRepositories(parsed?.success ? [...new Set(parsed.data.repositories.map(row => row.fullName))] : null);
      }).catch(() => {if (ownsContext()) setRepositories(null);});
    } else if (openContext === "environment") {
      setEnvironments(undefined);
      void desktopClient.listEnvironments().then(result => {
        if (!ownsContext()) return;
        const parsed = result.ok ? environmentsSchema.safeParse(result.data) : undefined;
        setEnvironments(parsed?.success ? parsed.data.environments : null);
      }).catch(() => {if (ownsContext()) setEnvironments(null);});
    }
    return () => {current = false;};
  }, [active, openContext, canLoadContext, canLoadRepositories, releaseConfig]);
  const selectedRepository = canLoadContext && canLoadRepositories && repositories?.includes(repository) ? repository : undefined;
  async function loadPlanContext(): Promise<{ repositories: string[] | null; environments: EnvironmentOption[] | null }> {
    const repositoryList = !canLoadRepositories ? null : repositories ?? await desktopClient.listGithubRepositories().then(result => {
      const parsed = result.ok ? repositoriesSchema.safeParse(result.data) : undefined;
      return parsed?.success ? [...new Set(parsed.data.repositories.map(row => row.fullName))] : null;
    }, () => null);
    const environmentList = environments ?? await desktopClient.listEnvironments().then(result => {
      const parsed = result.ok ? environmentsSchema.safeParse(result.data) : undefined;
      return parsed?.success ? parsed.data.environments : null;
    }, () => null);
    return { repositories: repositoryList, environments: environmentList };
  }
  async function createPlan(text: string) {
    const revision = desktopClient.getContextRevision();
    setPlanning(true); setPlanNote(undefined);
    try {
      const loaded = await loadPlanContext();
      if (releaseConfig !== desktopClient.config || revision !== desktopClient.getContextRevision()) return;
      if (loaded.repositories) setRepositories(loaded.repositories);
      if (loaded.environments) setEnvironments(loaded.environments);
      // What the goal names wins; the chips fill in what it doesn't name.
      const repositoryChoice = repositoryFromText(text, loaded.repositories ?? []) ?? (loaded.repositories?.includes(repository) ? repository : undefined)
        ?? (loaded.repositories?.length === 1 ? loaded.repositories[0] : undefined);
      const candidates = environmentCandidates(text, loaded.environments ?? []);
      const chipEnvironment = loaded.environments?.find(item => item.id === environmentId);
      // The goal decides when it names one environment. When it fits several, the chip settles it if the chip
      // holds one of them; a goal that names an environment never runs against a different chip choice.
      const environmentChoice = candidates.length === 1 ? candidates[0]
        : candidates.length > 1 ? candidates.find(item => item.id === chipEnvironment?.id)
          : environmentMentioned(text, loaded.environments ?? []) ? undefined : chipEnvironment;
      const missing = [!repositoryChoice && "repository", !environmentChoice && "environment"].filter(Boolean);
      if (!environmentChoice && loaded.environments?.length && (candidates.length > 1 || environmentMentioned(text, loaded.environments))) {
        setPlanNote(candidates.length > 1
          ? `Your goal fits ${candidates.length} environments: ${candidates.map(item => item.name).join(", ")}. Choose one with the Environment chip, then Create plan again.`
          : "Your goal names an environment this workspace doesn't have. Choose the environment with the Environment chip, or use its exact name in the goal.");
        if (repositoryChoice) setRepository(repositoryChoice);
        return;
      }
      if (!repositoryChoice || !environmentChoice) {
        const unavailable = (!repositoryChoice && !loaded.repositories?.length) || (!environmentChoice && !loaded.environments?.length);
        setPlanNote(unavailable
          ? !canLoadRepositories ? "Plans need GitHub access for this workspace. Connect GitHub in Settings → Integrations." : "V19 couldn't list this workspace's repositories or environments. Check Settings → Environments and the GitHub connection, then try again."
          : `Choose the ${missing.join(" and ")} for this plan, or name ${missing.length > 1 ? "them" : "it"} in the goal.`);
        if (repositoryChoice) setRepository(repositoryChoice);
        if (environmentChoice) setEnvironmentId(environmentChoice.id);
        return;
      }
      setRepository(repositoryChoice); setEnvironmentId(environmentChoice.id);
      const goal = goalFromText(text, mode.intent === "rollback" ? "rollback" : "ship");
      setPlan(current => ({
        key: (current?.key ?? 0) + 1,
        changeWindowRule: environmentChoice.changeWindowRule,
        target: { goal, text, repository: repositoryChoice, environment: environmentChoice, ...(goal === "ship" ? sourceFromText(text) : {}) },
      }));
    } finally {
      setPlanning(false);
    }
  }
  const selectedEnvironment = canLoadContext ? environments?.find(item => item.id === environmentId) : undefined;
  function closeContext() {
    setOpenContext(undefined);
    contextOpener.current?.focus({preventScroll: true});
  }

  function toggleContext(field: "repository" | "environment", opener: HTMLButtonElement) {
    if (openContext === field) {
      closeContext();
      return;
    }
    contextOpener.current = opener;
    setOpenContext(field);
  }
  const [activityFilter, setActivityFilter] = useState<"all" | "draft" | "submitted" | "closed">("all");
  const [recent, setRecent] = useState<{ owner: string; config: typeof desktopClient.config; releases: RecentRelease[] | null; loadedRows?: RecentRelease[]; nextActions: RecentRelease[]; counts?: ReleaseCounts; returnActivity?: SavedReleaseLink; newerVersion?: number }>();
  const activityHeading = useRef<HTMLHeadingElement>(null);
  const activityRows = useRef(new Map<string, HTMLButtonElement>());
  const actionRows = useRef(new Map<string, HTMLButtonElement>());
  const nextActionOrigin = useRef<SavedReleaseLink | undefined>(undefined);
  const restoredActivity = useRef<SavedReleaseLink | undefined>(undefined);
  useEffect(() => {
    if (!active || releaseConfig !== desktopClient.config) return;
    const revision = desktopClient.getContextRevision();
    let current = true;
    void (async () => {
      let releases: RecentRelease[] | null = null;
      let loadedRows: RecentRelease[] | undefined;
      let counts: ReleaseCounts | undefined;
      let nextActions: RecentRelease[] = [];
      let newerVersion: number | undefined;
      try {
        const response = await desktopClient.deploymentRequests();
        if (response.ok) {
          const unique = new Map<string, RecentRelease>();
          for (const release of response.data) {
            if (!release.id || !release.title || typeof release.status !== "string" || !Number.isSafeInteger(release.version) || release.version < 1) continue;
            if ((unique.get(release.id)?.version ?? 0) >= release.version) continue;
            const context = release.releaseContext;
            const nextAction = (release.status === "draft" || release.status === "submitted") &&
              context?.approval && context.readiness && Array.isArray(context.readiness.blockers) && context.recovery
              ? releaseJourney({status: release.status, ...context.approval, ...context.readiness,
                rollbackAvailability: context.recovery.rollbackAvailability, stale: false}).next.title
              : undefined;
            unique.set(release.id, {
              id: release.id, version: release.version, title: release.title, status: release.status,
              updatedAt: release.updatedAt, environment: context?.scope?.targetEnvironment ?? null,
              window: context?.window ?? null,
              nextAction,
            });
          }
          const rows = [...unique.values()].sort((a, b) =>
            (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
          counts = {loaded: rows.length, draft: 0, submitted: 0, closed: 0};
          for (const row of rows) {
            if (row.status === "draft" || row.status === "submitted" || row.status === "closed") counts[row.status]++;
          }
          if (returnActivity) {
            const currentRelease = unique.get(returnActivity.id);
            if (currentRelease && currentRelease.version > returnActivity.version) newerVersion = currentRelease.version;
          }
          // Open releases (waiting on review, then drafts) come before closed ones; newest first within each.
          releases = orderActionFirst(rows, releaseRequestStage).slice(0, 4);
          loadedRows = rows;
          nextActions = rows.filter(row => row.nextAction).slice(0, 3);
        }
      } catch {
        // The rest of Home remains usable when the release service is unavailable.
      }
      if (current && releaseConfig === desktopClient.config && revision === desktopClient.getContextRevision()) {
        setRecent({ owner: releaseOwner, config: releaseConfig, releases, loadedRows, nextActions, counts, returnActivity, newerVersion });
      }
    })();
    return () => { current = false; };
  }, [active, releaseOwner, releaseConfig, returnActivity]);
  useLayoutEffect(() => {
    if (!active || !returnActivity || recent?.returnActivity !== returnActivity || restoredActivity.current === returnActivity) return;
    restoredActivity.current = returnActivity;
    const focused = document.activeElement;
    if (focused !== document.body && !focused?.closest("[hidden]")) return;
    const nextAction = nextActionOrigin.current === returnActivity ? actionRows.current.get(returnActivity.id) : undefined;
    (nextAction ?? activityRows.current.get(returnActivity.id) ?? activityHeading.current)?.focus();
  }, [active, recent, returnActivity]);
  const ownedActivity = recent?.owner === releaseOwner && recent.config === releaseConfig &&
    recent.returnActivity === returnActivity ? recent : undefined;
  // Optional activity filter over the already-loaded rows; it never issues another request.
  const releases = activityFilter === "all" || !ownedActivity?.loadedRows ? ownedActivity?.releases
    : ownedActivity.loadedRows.filter(release => release.status === activityFilter).slice(0, 4);
  const today = new Date();
  const hour = today.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  // An email (older servers, or a sign-up without a name) becomes "Rosa", never "rosa@quarrypay.test".
  const firstName = personDisplayName(displayName, displayName?.includes("@") ? displayName : undefined)?.split(/\s+/)[0];
  return <section aria-label="V19 welcome" className="studio-home min-h-0 flex-1 overflow-y-auto bg-axiom-bg">
    <header className="studio-home-heading">
      <div>
        <h1>{firstName ? `${greeting}, ${firstName}.` : `${greeting}.`}</h1>
        <p>Your workspace, ready for the next change.</p>
      </div>
      <time dateTime={today.toISOString()}>{today.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</time>
    </header>
    {askWorkspaceUse && onOpenSetup && <WorkspaceUseCard/>}
    {workspace && onOpenSetup && <SetupChecklist workspace={workspace} active={active} onOpen={onOpenSetup}/>}
    {/* Invited members cannot do the owner steps; they get the job their role was given instead. */}
    {workspace && !onOpenSetup && onDeploy && <MemberStartCard workspace={workspace} active={active} onOpenDeployments={onDeploy}/>}
    {workspace && <FirstReceipt key={workspace} active={active}/>}
    {onEditPlannerDraft && onReviewPlan && <form className="studio-home-planner" aria-label="Workspace planner" onSubmit={event => {
      event.preventDefault();
      if (!draft.trim() || releaseConfig !== desktopClient.config || planBlocked || planning) return;
      if (buildsPlan) { void createPlan(draft.trim()); return; }
      const context = selectedRepository || selectedEnvironment ? {
        repository: selectedRepository,
        environmentSlug: selectedEnvironment?.slug,
      } : undefined;
      onReviewPlan(mode.intent, draft, context);
    }}>
      <div className="studio-home-planner-modes" role="group" aria-label="Planning intent">
        {plannerModes.map((choice, index) => <button key={choice.intent} type="button" aria-pressed={plannerIndex === index} onClick={() => { setPlannerIndex(index); setPlanNote(undefined); }}>{choice.label}</button>)}
      </div>
      <textarea className="studio-home-planner-draft" aria-label="Planning request" aria-describedby="studio-home-planner-note" value={draft} placeholder={mode.placeholder}
        maxLength={HOME_DRAFT_MAX_LENGTH} onChange={event => onEditPlannerDraft(mode.intent, event.target.value)} />
      <div className="studio-home-planner-actions">
        <div className="studio-home-context-actions">
          {canLoadRepositories && <button type="button" className="studio-home-context-chip" aria-label={selectedRepository ? `Choose repository, selected ${selectedRepository}` : "Choose repository"}
            aria-expanded={openContext === "repository"} aria-controls={openContext === "repository" ? "studio-home-context" : undefined}
            onClick={event => toggleContext("repository", event.currentTarget)}><GitBranch size={14} aria-hidden /><span>{selectedRepository ?? "Repository"}</span></button>}
          {canLoadContext && <button type="button" className="studio-home-context-chip" aria-label={selectedEnvironment ? `Choose environment, selected ${selectedEnvironment.name}` : "Choose environment"}
            aria-expanded={openContext === "environment"} aria-controls={openContext === "environment" ? "studio-home-context" : undefined}
            onClick={event => toggleContext("environment", event.currentTarget)}><Layers size={14} aria-hidden /><span>{selectedEnvironment?.name ?? "Environment"}</span></button>}
          <span id="studio-home-planner-note" role={planNote ? "alert" : undefined}>{planBlocked ? releasePlanBlockedReason : planNote ?? mode.note}</span>
        </div>
        {openContext && canLoadContext && <div ref={contextPanel} id="studio-home-context" role="region" tabIndex={-1}
          aria-label={openContext === "repository" ? "Repository planning context" : "Environment planning context"}
          className="studio-home-context" onKeyDown={event => {
            if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
              (event.target instanceof Element && event.target.closest("select"))) return;
            event.preventDefault();
            closeContext();
          }}>
          {openContext === "repository" && canLoadRepositories && <label>
            <span>Repository</span>
            <select value={selectedRepository ?? ""} disabled={!repositories?.length} onChange={event => setRepository(event.target.value)}>
              <option value="">{repositories === undefined ? "Loading repositories…" : repositories === null ? "Repositories unavailable" : repositories.length ? "No repository selected" : "No repositories returned"}</option>
              {repositories?.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>}
          {openContext === "environment" && <label>
            <span>Environment</span>
            <select value={selectedEnvironment?.id ?? ""} disabled={!environments?.length} onChange={event => setEnvironmentId(event.target.value)}>
              <option value="">{environments === undefined ? "Loading environments…" : environments === null ? "Environments unavailable" : environments.length ? "No environment selected" : "No environments returned"}</option>
              {environments?.map(item => <option key={item.id} value={item.id}>{item.name} · {item.slug}</option>)}
            </select>
          </label>}
          <button type="button" className="studio-home-context-chip studio-home-context-done" onClick={closeContext}>Done</button>
        </div>}
        <button type="submit" className="studio-home-plan-submit" disabled={!draft.trim() || Boolean(planBlocked) || planning} aria-describedby={planBlocked ? "studio-home-planner-note" : undefined}><ArrowRight size={15} aria-hidden />{planning ? "Planning…" : mode.action}</button>
      </div>
    </form>}
    {plan && onHandOff && <HomePlanRunner key={plan.key} target={plan.target} changeWindowRule={plan.changeWindowRule} active={active}
      deployBlockedReason={deployBlockedReason} onOpenRelease={onOpenSavedRelease} onOpenDeployments={onDeploy} onHandOff={onHandOff}
      onClose={() => setPlan(undefined)} />}
    {needsYouArea}
    <HomePulse counts={ownedActivity?.counts} rows={ownedActivity?.loadedRows} onDeploy={onOpenChangeRequests ?? onDeploy} onFilter={state => {
      setActivityFilter(state);
      activityHeading.current?.focus();
    }}/>
    <div className="studio-home-activity-layout">
    <div className="studio-home-activity-column">
    <section className="studio-home-activity" data-has-rows={Boolean(releases?.length)} aria-labelledby="home-recent-releases">
      <div className="studio-home-activity-heading">
        <h2 ref={activityHeading} tabIndex={-1} id="home-recent-releases">Recent deployment activity</h2>
        <span className="studio-home-activity-tools">
          <label className="studio-home-activity-filter"><span className="sr-only">Filter recent activity by request state</span>
            <select value={activityFilter} disabled={!ownedActivity?.loadedRows} onChange={event => setActivityFilter(event.target.value as typeof activityFilter)}>
              <option value="all">All states</option><option value="draft">Drafts</option><option value="submitted">Submitted</option><option value="closed">Closed</option>
            </select>
          </label>
          <button type="button" onClick={onOpenChangeRequests ?? onDeploy} className="inline-flex items-center gap-2 text-zinc-400 hover:text-zinc-100">View all <ArrowRight aria-hidden size={15} /></button>
        </span>
      </div>
      {ownedActivity?.newerVersion && returnActivity && <p className="studio-home-audit-caption" role="status">
        This release has a newer saved version. Review version {ownedActivity.newerVersion} to continue.
      </p>}
      {releases?.length ? <div className="studio-home-table">
        <div className="studio-home-release-head studio-home-release-grid" aria-hidden="true">
          <span>Release / service</span><span>Environment</span><span>Request state</span><span>Updated</span>
        </div>
        <ul>{releases.map(release => {
          const updated = new Date(release.updatedAt);
          return <li key={release.id}>
            <button type="button" ref={node => {
              if (node) activityRows.current.set(release.id, node);
              else activityRows.current.delete(release.id);
            }} onClick={() => onOpenSavedRelease({ id: release.id, version: release.version })}
              className="studio-home-release-grid studio-home-release-row">
              <span className="studio-home-release-title"><Box aria-hidden size={16} /><span>{release.title}{" "}<small>v{release.version}</small></span></span>
              <span><span className="studio-home-environment">{release.environment || "Unspecified"}</span></span>
              <span>{(() => { const t = releaseRequestTone(release.status); return <StatusBadge tone={t.tone} shape={t.shape}>{sentenceCase(release.status)}</StatusBadge>; })()}</span>
              <span>{Number.isFinite(updated.getTime()) ? <time dateTime={updated.toISOString()}>{updated.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time> : "Unavailable"}</span>
            </button>
          </li>;
        })}</ul>
      </div> : releases === undefined ? <div className="mt-3"><SkeletonRows rows={3} label="Loading recent releases…"/></div> : <p role="status" className="studio-home-empty-note">{
        releases === null ? "Recent releases are unavailable." : activityFilter !== "all" ? "No loaded releases in this state." : "No saved releases yet. Deploy runs are listed in Deployments → Runs."
      }</p>}
    </section>
    {canLoadContext && <HomeReleaseAudit active={active} config={releaseConfig}/>}
    </div>
    <div className="studio-home-side-column">
      <section className="studio-home-next-actions" aria-labelledby="home-next-actions">
        <div className="studio-home-activity-heading"><h2 id="home-next-actions">Next actions</h2></div>
        {ownedActivity?.nextActions.length ? <ul>{ownedActivity.nextActions.map(release => (
          <li key={release.id}>
            <button type="button" aria-label={`${release.nextAction} for ${release.title}, saved version ${release.version}`} ref={node => {
              if (node) actionRows.current.set(release.id, node);
              else actionRows.current.delete(release.id);
            }} onClick={() => {
              const link = {id: release.id, version: release.version};
              nextActionOrigin.current = link;
              onOpenSavedRelease(link);
            }}>
              <ListChecks aria-hidden size={15}/>
              <span><strong>{release.nextAction}</strong><small>{release.title} · v{release.version}</small></span>
              <ChevronRight aria-hidden size={14}/>
            </button>
          </li>
        ))}</ul> : <p role="status" className="studio-home-audit-caption">{
          releases === undefined ? "Loading release actions…" :
          releases === null ? "Release actions are unavailable." : "No next actions in the loaded releases."
        }</p>}
      </section>
      <UpcomingChangeWindows rows={ownedActivity?.loadedRows} onOpen={link => { nextActionOrigin.current = undefined; onOpenSavedRelease(link); }}/>
    <nav aria-label="Workspace actions" className="studio-home-actions">
      <div className="studio-home-activity-heading"><h2>Go to</h2></div>
      <button type="button" onClick={onDeploy} data-hint="Pick an environment and a commit"><Layers aria-hidden size={16} />Deploy a change</button>
      <button type="button" onClick={onBuild} data-hint="Ask, build or investigate with V19"><Sparkles aria-hidden size={16} />Work with the Agent</button>
      <button type="button" onClick={onBot} data-hint="Saved steps, each one approved"><ArrowRight aria-hidden size={16} />Run a runbook</button>
      <button type="button" onClick={onAutomate} data-hint="Scheduled jobs and their latest runs"><SquareStack aria-hidden size={16} />Open batches</button>
    </nav>
    </div>
    </div>
  </section>;
}

/** Recorded workflow runs over the last 30 days with a daily sparkline; unknown stays unknown. */
const releaseStateParts = [
  {key: "draft", label: "draft", tone: "muted"},
  {key: "submitted", label: "waiting", tone: "amber"},
  {key: "closed", label: "closed", tone: "green"},
] as const;

/** Home's live summary: each card shows its data visually and opens the exact list behind it. */
export function HomePulse({counts, rows, onDeploy, onFilter}: {counts?: ReleaseCounts; rows?: RecentRelease[]; onDeploy: () => void; onFilter: (state: "draft" | "submitted") => void}) {
  const titles = (state: "draft" | "submitted") => (rows ?? []).filter(row => row.status === state);
  const split = counts ? releaseStateParts.filter(part => counts[part.key] > 0) : [];
  const count = (key: keyof ReleaseCounts) => typeof counts?.[key] === "number" ? <AnimatedNumber value={counts[key]}/> : "—";
  const list = (state: "draft" | "submitted", empty: string) => {
    const items = titles(state);
    return <ul className="delivery-pulse-list">
      {items.slice(0, 2).map(row => <li key={row.id}><span aria-hidden="true" className="delivery-pulse-dot" data-tone={state === "submitted" ? "amber" : undefined}/>{row.title}</li>)}
      {rows && items.length === 0 && <li className="delivery-pulse-quiet">{empty}</li>}
      {items.length > 2 && <li className="delivery-pulse-quiet">+{items.length - 2} more</li>}
    </ul>;
  };
  return <dl aria-label="Loaded release summary" aria-busy={counts === undefined} className="delivery-pulse-cards studio-home-pulse">
    <div className="delivery-pulse-card" data-tone="blue">
      <dt>Change requests</dt>
      <dd className="delivery-pulse-value">{count("loaded")}</dd>
      <div className="delivery-pulse-visual" aria-hidden="true">
        {split.length > 0 ? <span className="delivery-pulse-bar">{split.map(part => <span key={part.key} data-tone={part.tone} style={{flexGrow: counts![part.key]}}/>)}</span>
          : <span className="delivery-pulse-bar" data-empty="true"/>}
      </div>
      {split.length > 0 && <p className="delivery-pulse-foot delivery-pulse-legend">{split.map(part => <span key={part.key} data-tone={part.tone}>{counts![part.key]} {part.label}</span>)}</p>}
      {counts && <button type="button" className="delivery-pulse-open" aria-label="Open all change requests in Tickets" onClick={onDeploy}><span aria-hidden="true">→</span></button>}
    </div>
    <div className="delivery-pulse-card" data-tone="muted">
      <dt>Drafts</dt>
      <dd className="delivery-pulse-value">{count("draft")}</dd>
      {list("draft", "No drafts in progress")}
      {counts && <button type="button" className="delivery-pulse-open" aria-label="Show drafts in recent activity" onClick={() => onFilter("draft")}><span aria-hidden="true">→</span></button>}
    </div>
    <div className="delivery-pulse-card" data-tone={counts?.submitted ? "amber" : "muted"}>
      <dt>Waiting for review</dt>
      <dd className="delivery-pulse-value">{count("submitted")}</dd>
      {list("submitted", "Nothing waiting for review")}
      {counts && <button type="button" className="delivery-pulse-open" aria-label="Show releases waiting for review in recent activity" onClick={() => onFilter("submitted")}><span aria-hidden="true">→</span></button>}
    </div>
    <WorkflowRunTrend onOpen={onDeploy}/>
  </dl>;
}

function WorkflowRunTrend({onOpen}: {onOpen: () => void}) {
  const [summary, setSummary] = useState<DeploymentOutcomeSummaryDto | null | undefined>();
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.deploymentOutcomeSummary()).then(result => { if (live) setSummary(result.ok && typeof result.data?.recorded === "number" ? result.data : null); }).catch(() => { if (live) setSummary(null); });
    return () => { live = false; };
  }, []);
  const daily = summary?.daily && summary.daily.length > 1 ? summary.daily : undefined;
  const peak = daily ? Math.max(1, ...daily) : 1;
  const delta = summary && typeof summary.previousRecorded === "number" && summary.previousRecorded > 0
    ? Math.round(((summary.recorded - summary.previousRecorded) / summary.previousRecorded) * 100) : undefined;
  return <div className="delivery-pulse-card studio-home-runs" data-tone="green" title="Recorded workflow runs created in the last 30 days">
    <dt>Workflow runs</dt>
    <dd className="delivery-pulse-value">{summary === undefined ? "…" : summary === null ? "Unavailable" : <AnimatedNumber value={summary.recorded}/>}</dd>
    <p className="delivery-pulse-window">Last 30 days</p>
    {daily && summary && summary.recorded > 0 && <div className="delivery-pulse-columns" aria-hidden="true">{daily.map((value, index) => <span key={index} style={{"--h": `${Math.max(6, (value / peak) * 100)}%`, "--i": index} as CSSProperties} data-empty={value === 0 || undefined}/>)}</div>}
    {delta !== undefined && <p className="delivery-pulse-foot studio-home-runs-delta" data-direction={delta > 0 ? "up" : delta < 0 ? "down" : "flat"}>{delta > 0 ? "↑" : delta < 0 ? "↓" : "→"} {Math.abs(delta)}% <span>vs previous 30 days</span></p>}
    {summary && <button type="button" className="delivery-pulse-open" aria-label="Open recorded workflow runs in Deployments" onClick={onOpen}><span aria-hidden="true">→</span></button>}
  </div>;
}

/** Open and upcoming change windows across loaded, unclosed releases; times are recorded, the countdown uses this device's clock. */
export function UpcomingChangeWindows({rows, onOpen}: {rows?: RecentRelease[]; onOpen: (link: SavedReleaseLink) => void}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(id); }, []);
  const windows = (rows ?? []).filter(row => row.status !== "closed" && row.window)
    .map(row => ({row, state: changeWindowState(row.window!, now)}))
    .filter(({state}) => state.phase === "open" || state.phase === "upcoming")
    .sort((a, b) => (a.state.phase === "open" ? -1 : 0) - (b.state.phase === "open" ? -1 : 0) || (a.state.msToBoundary ?? 0) - (b.state.msToBoundary ?? 0))
    .slice(0, 3);
  if (!windows.length) return null;
  return <section className="studio-home-windows" aria-labelledby="home-change-windows">
    <div className="studio-home-activity-heading"><h2 id="home-change-windows">Change windows</h2></div>
    <ul>{windows.map(({row, state}) => <li key={row.id}>
      <button type="button" onClick={() => onOpen({id: row.id, version: row.version})} data-phase={state.phase}
        aria-label={`${row.title}, version ${row.version}: ${state.phase === "open" ? `window open, closes in ${formatCountdown(state.msToBoundary!)}` : `window opens in ${formatCountdown(state.msToBoundary!)}`}`}>
        <StatusIconChip tone={state.phase === "open" ? "green" : "blue"} shape={state.phase === "open" ? "running" : "waiting"} size={12}/>
        <span><strong>{row.title}</strong><small>{state.phase === "open" ? `Open · closes in ${formatCountdown(state.msToBoundary!)}` : `Opens in ${formatCountdown(state.msToBoundary!)}`}{row.environment ? ` · ${row.environment}` : ""}</small></span>
        <span className="studio-home-window-progress" aria-hidden="true"><span style={{width: `${state.progress * 100}%`}}/></span>
      </button>
    </li>)}</ul>
  </section>;
}

const pipelineStages = [
  {label: "Plan", detail: "Scope the exact change", Icon: FileText},
  {label: "Validate", detail: "Planned validation steps", Icon: ListChecks},
  {label: "Approve", detail: "Independent review", Icon: Users},
  {label: "Deploy", detail: "Governed execution", Icon: Play},
  {label: "Verify", detail: "Recorded evidence, planned rollback", Icon: ShieldCheck},
] as const;

/** The governed release path, as an explainer. It shows no live status. */
export function ReleasePipeline({onOpen}: {onOpen: () => void}) {
  const motionOk = useAllowMotion();
  return <section className="studio-home-pipeline" aria-labelledby="studio-home-pipeline-title">
    <div className="studio-home-pipeline-head">
      <div><h2 id="studio-home-pipeline-title">Release pipeline</h2><p>The same five steps as each release’s lifecycle in Deployments. Each needs its own recorded evidence; recovery follows the planned rollback.</p></div>
      <button type="button" className="studio-home-pipeline-link" onClick={onOpen}>Open Deployments <ArrowRight size={14} aria-hidden="true"/></button>
    </div>
    <div className="studio-home-pipeline-track">
      <motion.span className="studio-home-pipeline-rail" aria-hidden="true" initial={motionOk ? {scaleX: 0} : false} animate={{scaleX: 1}} transition={{duration: 1.1, ease: [0.22, 1, 0.36, 1]}}/>
      <ol>{pipelineStages.map(({label, detail, Icon}, index) => <motion.li key={label} data-stage={label.toLowerCase()}
        initial={motionOk ? {opacity: 0, y: 8} : false} animate={{opacity: 1, y: 0}} transition={{duration: 0.45, delay: 0.08 * index, ease: [0.22, 1, 0.36, 1]}}>
        <span className="studio-home-pipeline-node"><Icon size={16} aria-hidden="true"/></span>
        <span className="studio-home-pipeline-step">Step {index + 1}</span>
        <strong>{label}</strong><span className="studio-home-pipeline-detail">{detail}</span>
      </motion.li>)}</ol>
    </div>
  </section>;
}
