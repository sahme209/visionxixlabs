import { cockpitOrigin } from "../lib/cockpitOrigin";
import { LocalV19AiPanel } from "../components/LocalV19AiPanel";
import { AgentKeyCheck } from "../components/AgentKeyCheck";
import { humanError, plainError } from "../lib/errorMessages";
import { useDesktopUsage, type DesktopUsageRead } from "../lib/useDesktopUsage";
import { DESKTOP_PRODUCT_NAME } from "../lib/desktopMetadata";
import {GovernanceWorkspacePreview} from './GovernanceWorkspacePreview';
import {OutlookIntegrationCard} from '../components/OutlookIntegrationCard';
import { SignalProviderConnections } from "../components/SignalProviderConnections";
import { ReleaseHealthPanel } from "../components/ReleaseHealthPanel";
import {ProviderLogo,ProviderLogoGroup,type CatalogProvider} from "../components/CatalogIcon";
import { browserNavigationIntentPath, parseBrowserNavigationIntent } from "../../../lib/desktop/browserNavigationIntent";
import { Disclosure } from "../components/Disclosure";
import { isVerifiedIntegrationStatus } from "../lib/integrationStatusPresentation";
import {type DesktopUsageSummary} from "../../../lib/desktop/desktopBillingSummary";
import { AGENT_PROFILES } from "../../../lib/axiom/agentRuntime/agentProfiles";
import { DeploymentWorkflowEvidence } from "../components/DeploymentWorkflowEvidence";
import { EnvironmentConfigurationPanel } from "../components/EnvironmentConfigurationPanel";
import { RolloutStrategyHelper } from "../components/RolloutStrategyHelper";
import { AuditIntegrityPanel } from "../components/AuditIntegrityPanel";
import {AzureGuidedConnection} from "../components/AzureGuidedConnection";
import {AwsGuidedConnection} from "../components/AwsGuidedConnection";
import {GcpGuidedConnection} from "../components/GcpGuidedConnection";
import { AwsReadOnlyEnrollment } from "../components/AwsReadOnlyEnrollment";
import { AzureReadOnlyEnrollment } from "../components/AzureReadOnlyEnrollment";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-shell";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronRight,
  CircleUserRound,
  Code2,
  Copy,
  CreditCard,
  FileText,
  GitBranch,
  KeyRound,
  Link2,
  LockKeyhole,
  LogOut,
  Palette,
  Plus,
  Server,
  Settings2,
  Search,
  ShieldCheck,
  Trees,
} from "lucide-react";
import { normalizeTags, planFanOut } from "../../../lib/releaseops/environmentTags";
import { evaluateChangeWindow, formatInRuleZone, formToRule, parseChangeWindowRule, ruleToForm, WEEKDAYS, type Weekday } from "../../../lib/releaseops/environmentChangeWindow";
import { findRollbackTarget, rollbackCommitMatches, type RollbackTarget } from "../../../lib/releaseops/rollbackTarget";
import { desktopClient, type FanOutStatusDto, type DatabaseChangeEvidence, type DeploymentExecution, type ServiceDeploymentTarget, type SbomChange, type EnterpriseAiUsageView, type VerifiedDesktopIdentity, type WorkspaceMember } from "../lib/desktopClient";
import { StatusIconChip } from "../components/StatusBadge";
import { desktopUpdateState } from "../../../lib/desktop/desktopVersionCompare";
import { DESKTOP_DISTRIBUTION } from "../lib/distribution";
import { useManagedPolicy } from "../lib/managedPolicyStore";
import { isScheduledDeployDue, nextOpeningAfterRefusal } from "../../../lib/releaseops/scheduledDeploy";
import { useSearchShortcut } from "../lib/useSearchShortcut";
import { deploymentObservationState } from "../lib/deploymentObservationState";
import { signOutDesktopCredentials } from "../lib/activeDesktopCredential";
import { normalizeAiProviderStatus, toggleApprovedModel, setApprovedGatewayDefault, removeUnavailableGatewayApprovals, isModelApproved, isConcreteGatewayModelId, type ModelPolicy, type ProviderModels } from "../lib/aiProviderStatus";
import { markNotificationPrefDirty, notifyResult, openExternal, type NotificationRequestResult } from "../lib/notifications";
import {
  readDesktopPreferences,
  writeDesktopPreferences,
  type DesktopPreferences,
} from "../lib/preferences";

const WEB_BASE = "https://visionxixlabs.com";
const preferenceReadIssue = "Local preferences could not be loaded. Reopen Settings to try again.";

/**
 * Desktop-safe integration inventory.
 *
 * The installed app must never imply that a provider is connected merely
 * because a browser setup page exists. These states are intentionally
 * conservative until the server has completed the tenant-scoped consent,
 * validation, and audit journey for the provider.
 */
const INTEGRATION_CENTER_ITEMS = [
  { group: "Cloud & delivery", name: "AWS, Azure & Google Cloud", detail: "Cloud access is tenant-scoped and least-privilege. A provider is not marked connected until server-side validation succeeds.", state: "Admin setup" },
] as const;

type Section =
  | "general"
  | "profile"
  | "appearance"
  | "plan"
  | "agents"
  | "models"
  | "permissions"
  | "git"
  | "worktrees"
  | "integrations"
  | "environments"
  | "identity";

const sectionKeywords: Record<Section, string> = {
  general: "startup notifications account installed desktop version updates releases about",
  profile: "name email session sign out logout",
  appearance: "theme density motion contrast accessibility",
  plan: "billing subscription tokens cost usage",
  agents: "chat keyboard enter conversation queue interrupt approvals key check credentials secrets cloud keys",
  models: "AI providers gateway approved models",
  permissions: "roles members organization access governance",
  git: "source control branches attribution pull requests",
  worktrees: "isolated workspace cleanup storage",
  integrations: "connections connectors providers",
  environments: "cloud deployment AWS Azure",
  identity: "OIDC SAML SCIM enterprise authentication",
};

const sectionGroups = ["Account & preferences", "Agent & security", "Development & connections"] as const;
const sections: Array<{ id: Section; label: string; icon: typeof CircleUserRound; group:typeof sectionGroups[number] }> = [
  { id: "general", group: "Account & preferences", label: "General", icon: Settings2 },
  { id: "profile", group: "Account & preferences", label: "Profile", icon: CircleUserRound },
  { id: "appearance", group: "Account & preferences", label: "Appearance", icon: Palette },
  { id: "plan", group: "Account & preferences", label: "Plan & usage", icon: CreditCard },
  { id: "agents", group: "Agent & security", label: "Agents", icon: Bot },
  { id: "models", group: "Agent & security", label: "Models", icon: Code2 },
  { id: "permissions", group: "Agent & security", label: "Permissions", icon: ShieldCheck },
  { id: "git", group: "Development & connections", label: "Git & PRs", icon: GitBranch },
  { id: "environments", group: "Development & connections", label: "Environments", icon: Server },
  { id: "identity", group: "Agent & security", label: "Identity", icon: KeyRound },
  { id: "worktrees", group: "Development & connections", label: "Worktrees", icon: Trees },
  { id: "integrations", group: "Development & connections", label: "Integrations", icon: Link2 },
];

export function SettingsView({ identity, initialSection, onClose, onOpenRepository, onSignOut, desktopUsage, usageRequest }: { onSignOut?: () => Promise<void>; identity: VerifiedDesktopIdentity; initialSection?: "models" | "agents" | "plan" | "integrations" | "environments"; desktopUsage?: DesktopUsageRead; usageRequest?: number; onOpenRepository?: () => void; onClose?: () => void }) {
  const [governancePreview, setGovernancePreview] = useState<"records" | "limits">();
  const [search, setSearch] = useState("");
  const [active, setActive] = useState<Section>(initialSection ?? "general");
  const sectionContent = useRef<HTMLDivElement>(null);
  const sectionNav = useRef<HTMLElement>(null);
  const sectionSearch = useRef<HTMLInputElement>(null);
  const focusSectionOnChange = useRef(Boolean(initialSection));
  useEffect(() => {
    if (focusSectionOnChange.current) {
      focusSectionOnChange.current = false;
      if (sectionContent.current) {
        sectionContent.current.scrollTop = 0;
        sectionContent.current.focus();
      }
    }
  }, [active]);

  useEffect(() => {
    if (initialSection) openSection(initialSection);
  }, [initialSection, usageRequest]);

  function openSection(section: Section) {
    setSearch("");
    if (section === active) {
      sectionContent.current?.focus();
      return;
    }
    focusSectionOnChange.current = true;
    setActive(section);
  }

  const [prefs, setPrefs] = useState<DesktopPreferences | null>(null);
  const [preferenceReadFailed, setPreferenceReadFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const preferenceWriteInFlight = useRef(false);
  const [preferenceSaveUnconfirmed, setPreferenceSaveUnconfirmed] = useState(false);
  const settingsMounted = useRef(true);
  const savedNoticeTimer = useRef<number | undefined>(undefined);
  useEffect(() => { settingsMounted.current = true; return () => { settingsMounted.current = false; window.clearTimeout(savedNoticeTimer.current); }; }, []);
  const [error, setError] = useState<string | null>(null);
  const [showSignOut, setShowSignOut] = useState(false);
  const [auditLogOpenFailed, setAuditLogOpenFailed] = useState(false);
  useSearchShortcut(sectionSearch, !showSignOut && !governancePreview);

  useEffect(() => {
    let current = true;
    readDesktopPreferences().then(value => { if (current) setPrefs(value); })
      .catch(() => { if (current) setPreferenceReadFailed(true); });
    return () => { current = false; };
  }, []);

  async function savePreferences(next: DesktopPreferences) {
    if (preferenceWriteInFlight.current || preferenceSaveUnconfirmed || !prefs) return;
    preferenceWriteInFlight.current = true;
    const previous = prefs;
    window.clearTimeout(savedNoticeTimer.current);
    setSavingPreferences(true); setSaved(false); setError(null); setPrefs(next);
    try {
      await writeDesktopPreferences(next);
      markNotificationPrefDirty();
      if (settingsMounted.current) {
        setSaved(true);
        savedNoticeTimer.current = window.setTimeout(() => setSaved(false), 1800);
      }
    } catch {
      if (settingsMounted.current) {
        setPrefs(previous); setPreferenceSaveUnconfirmed(true);
        setError("This preference change could not be confirmed. Reopen Settings to check it before making another change.");
      }
    } finally {
      preferenceWriteInFlight.current = false;
      if (settingsMounted.current) setSavingPreferences(false);
    }
  }

  async function openAuditLog() {
    setAuditLogOpenFailed(false);
    try {
      await open(`${cockpitOrigin()}/control/audit-security`);
    } catch {
      if (settingsMounted.current) setAuditLogOpenFailed(true);
    }
  }

  async function signOut() {
    try {
      if (onSignOut) { await onSignOut(); return; }
      await signOutDesktopCredentials();
      window.location.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-out could not be saved. Retry when secure storage is available.");
    }
  }

  const preferenceControls = {prefs, onSave: savePreferences, preferencesLocked: savingPreferences || preferenceSaveUnconfirmed};

  if (import.meta.env.DEV && governancePreview) return <GovernanceWorkspacePreview identity={identity} executionLimits={governancePreview === "limits"} onClose={() => setGovernancePreview(undefined)} />;
  return (
    <div className="settings-workbench studio-settings relative flex min-h-0 flex-1 flex-col bg-axiom-bg">
      <header className="studio-settings-heading">
        <div>
          <h1>Settings</h1>
          <p>Workspace identity, access, safety, and personal preferences.</p>
        </div>
        <button type="button" className="btn-secondary" aria-describedby="settings-audit-scope" onClick={() => void openAuditLog()}>
          <FileText size={15} strokeWidth={1.75} aria-hidden="true" />View audit log
        </button>
        <span id="settings-audit-scope" className="sr-only">Opens Audit &amp; Security for the workspace selected in your browser. Access requires a workspace owner or administrator.</span>
        {auditLogOpenFailed && <div className="studio-settings-audit-error" role="alert">The audit log could not be opened. Try again.</div>}
      </header>
      <div className="studio-settings-grid grid min-h-0 flex-1">
        <nav ref={sectionNav} aria-label="Settings sections" className="min-h-0 overflow-y-auto border-r border-white/6 bg-axiom-surface px-3 pb-5 pt-8">
          <p className="studio-settings-nav-label">Workspace settings</p>
          <label className="mb-4 flex items-center gap-2 rounded-lg border border-white/8 bg-white/2.5 px-2.5 py-2 text-zinc-500">
            <Search aria-hidden className="h-3.5 w-3.5 shrink-0" />
            <input data-help-id="settings.workspace.section-search" ref={sectionSearch} type="search" aria-label="Search settings" aria-keyshortcuts="/" placeholder="Search settings" value={search} onChange={event => setSearch(event.target.value)} className="min-w-0 w-full bg-transparent text-xs text-zinc-200 outline-hidden placeholder:text-zinc-400" />
            <kbd aria-hidden="true" className="studio-settings-search-key">/</kbd>
          </label>
          {search.trim() && !sections.some(section => `${section.label} ${sectionKeywords[section.id]}`.toLowerCase().includes(search.trim().toLowerCase())) && <p role="status" className="px-3 py-2 text-xs text-zinc-500">No matching settings.</p>}
          {sectionGroups.map(group => {const visible=sections.filter(section=>section.group===group&&(!search.trim()||`${section.label} ${sectionKeywords[section.id]}`.toLowerCase().includes(search.trim().toLowerCase())));return visible.length>0&&<div key={group} role="group" aria-label={group} className="mb-4"><p className="mb-1 px-3 text-[10px] font-medium uppercase tracking-wider text-zinc-500">{group}</p>{visible.map(({ id, label, icon: Icon }) => (
            <button data-help-id="settings.workspace.section-select"
              key={id}
              type="button"
              onClick={() => openSection(id)}
              aria-current={active === id ? "page" : undefined}
              className={`relative flex w-full items-center gap-3 rounded-md py-2 pl-3 pr-2 text-left text-[13px] transition-colors ${
                active === id ? "bg-white/6 text-white" : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {active === id && <span aria-hidden className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-white" />}
              <Icon aria-hidden className="h-[15px] w-[15px]" strokeWidth={1.75} />
              <span>{label}</span>
            </button>
          ))}</div>})}
          <div className="mt-6 border-t border-white/6 pl-3 pt-5">
            <p className="text-[10px] uppercase tracking-[0.16em] text-zinc-400">Current workspace</p>
            {identity.workspaceName && <p className="mt-2 truncate text-xs text-white">{identity.workspaceName}</p>}
            <p className="mt-2 truncate text-xs text-zinc-400" title={identity.organizationId}>{identity.organizationId}</p>
            <p className="mt-1 text-[11px] text-zinc-400">{identity.kind === "desktop_session" ? "Paired desktop session" : "Enterprise recovery credential"}</p>
          </div>
          {onClose && <button data-help-id="settings.workspace.back-to-workspace" type="button" onClick={onClose} className="mt-3 flex items-center gap-2 rounded-md px-3 py-2 text-[13px] text-zinc-400 hover:bg-white/4 hover:text-white"><ArrowLeft aria-hidden className="h-4 w-4" />Back to workspace</button>}
        </nav>

        <div ref={sectionContent} role="region" aria-label="Current settings section" tabIndex={-1} onKeyDown={event => {
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
            (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable], [role="dialog"], [role="alertdialog"]'))) return;
          const selected = sectionNav.current?.querySelector<HTMLButtonElement>('button[aria-current="page"]');
          const target = selected ?? sectionSearch.current;
          if (!target) return;
          event.preventDefault();
          target.focus();
        }} className="min-h-0 min-w-0 overflow-y-auto studio-settings-content"><div className="w-full">
          {preferenceReadFailed && active !== "general" && <p role="alert" className="studio-settings-preference-issue">{preferenceReadIssue}</p>}
          {error && <div role="alert" className="mb-5 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>}
          {savingPreferences && <p role="status" className="mb-5 text-xs text-zinc-400">Saving on this computer…</p>}
          {saved && <div role="status" className="mb-5 flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"><Check className="h-4 w-4" />Saved on this computer.</div>}
          <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className="sr-only">Settings controls</legend>
          {active === "general" && <GeneralSection identity={identity} onOpenSection={openSection} {...preferenceControls} preferenceReadFailed={preferenceReadFailed} onOpenGovernance={() => setGovernancePreview("records")} onOpenExecutionLimits={() => setGovernancePreview("limits")} />}
          {active === "profile" && <ProfileSection identity={identity} {...preferenceControls} onRequestSignOut={() => setShowSignOut(true)} />}
          {active === "appearance" && <AppearanceSection {...preferenceControls} />}
          {active === "plan" && (desktopUsage ? <PlanSection identity={identity} read={desktopUsage} /> : <StandalonePlanSection identity={identity} />)}
          {active === "agents" && <AgentsSection {...preferenceControls} />}
          {active === "models" && <ModelsSection />}
          {active === "permissions" && <PermissionsSection identity={identity} />}
            {active === "git" && <GitSection />}
          {active === "environments" && <EnvironmentsSection identity={identity} />}
          {active === "identity" && <><IdentitySection identity={identity} /><AuditIntegrityPanel /><ChatApprovalsSection /><EnterpriseSection /></>}
          {active === "worktrees" && <WorktreesSection onOpenRepository={onOpenRepository} />}
          {active === "integrations" && <IntegrationsSection identity={identity} />}
          </fieldset>
        </div></div>
      </div>

      {showSignOut && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" role="dialog" aria-modal="true" aria-labelledby="sign-out-title">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-axiom-surface p-5 shadow-2xl">
            <h2 id="sign-out-title" className="text-lg font-semibold">Log out?</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-400">You’ll be logged out of {DESKTOP_PRODUCT_NAME} on this device. Externally running workflows are not canceled.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button data-help-id="settings.workspace.sign-out-cancel" type="button" onClick={() => setShowSignOut(false)} className="rounded-lg px-4 py-2 text-sm text-zinc-400 hover:bg-white/5 hover:text-white">Cancel</button>
              <button data-help-id="settings.workspace.sign-out-confirm" type="button" onClick={() => void signOut()} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-zinc-100">Log out</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function GeneralSection({ identity, onOpenSection, prefs, preferenceReadFailed, preferencesLocked, onSave, onOpenGovernance, onOpenExecutionLimits }: PreferenceSectionProps & {
  identity: VerifiedDesktopIdentity;
  onOpenSection: (section: Section) => void;
  preferenceReadFailed: boolean;
  onOpenGovernance: () => void;
  onOpenExecutionLimits: () => void;
}) {
  const [installedVersion, setInstalledVersion] = useState<string | null>();
  const managedPolicy = useManagedPolicy();
  const [releasePageError, setReleasePageError] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    let current = true;
    mounted.current = true;
    async function readVersion() {
      try {
        // Same read-only core command used by the installed Tauri SDK's
        // getVersion. A source/package version is not an installed receipt.
        const value = await invoke<unknown>("plugin:app|version");
        const displayable = typeof value === "string" && value.length <= 64 && /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(value);
        if (current) setInstalledVersion(displayable ? value : null);
      } catch { if (current) setInstalledVersion(null); }
    }
    void readVersion();
    return () => { current = false; mounted.current = false; };
  }, []);
  async function reviewReleases() {
    setReleasePageError(false);
    try { await open(`${WEB_BASE}/download`); }
    catch { if (mounted.current) setReleasePageError(true); }
  }
  const access = useWorkspaceAccessOverview(identity);
  const owners = access.members?.filter(member => member.role === "owner" && member.acceptedAt &&
    Number.isFinite(Date.parse(member.acceptedAt))).map(member => member.displayName?.trim() || member.email) ?? [];
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return <div className="studio-settings-general">
    <div className="studio-settings-overview-column">
    <h2 className="studio-settings-general-title">General</h2>
    <dl className="studio-settings-facts">
      <WorkspaceNameFact key={`name-${identity.organizationId}`} name={identity.workspaceName} canRename={identity.kind === "desktop_session" && (identity.role === "owner" || identity.role === "admin")} />
      <WorkspaceIdFact key={identity.organizationId} id={identity.organizationId} />
      <div><dt>Device time zone</dt><dd>{localZone || "Unavailable"}</dd></div>
      {identity.kind === "desktop_session" && <div className="studio-settings-owner-fact">
        <dt>{owners.length > 1 ? "Owners" : "Owner"}</dt>
        <dd>{access.members === undefined ? "Checking…" :
          access.members === null ? "Unavailable" : owners.length ? owners.join(", ") : "No accepted owner recorded"}</dd>
      </div>}
    </dl>
    <div className="studio-settings-configuration">
      {([
        {id: "environments", title: "Environments", description: "Review configured deployment targets.", action: "Review environments"},
        {id: "models", title: "Models & AI", description: "Review the workspace's model policy.", action: "Review models"},
        {id: "identity", title: "Security", description: "Review workspace identity settings.", action: "Review identity"},
      ] as const).map(({id, title, description, action}) => (
        <section key={id} aria-labelledby={`settings-overview-${id}`}>
          <h2 id={`settings-overview-${id}`}>{title}</h2>
          <div>
            <p>{description}</p>
            <button data-help-id={`settings.workspace.overview-${id}`} type="button" className="btn-secondary" onClick={() => onOpenSection(id)}>{action}</button>
          </div>
        </section>
      ))}
    </div>
    <section className="studio-settings-overview-links" aria-label="Account">
      <h2>Account</h2>
      <ActionRow title={identity.displayName?.trim() || "Account profile"} detail="Review the verified identity for this session." action={<button type="button" className="btn-secondary" onClick={() => onOpenSection("profile")}>Review profile</button>} />
      <ActionRow title="Account settings" detail="Manage your personal profile in the secure browser." action={<WebButton href="/account" label="Open" />} />
      {import.meta.env.DEV && <ActionRow title="Governance evidence preview" detail="Inspect saved evidence and baseline history. Enforcement and authoring remain unavailable in this local preview." action={<button data-help-id="settings.workspace.governance-evidence-preview" type="button" className="btn-secondary" onClick={onOpenGovernance}>Inspect saved Governance</button>} />}
      {import.meta.env.DEV && <ActionRow title="Execution limits preview" detail="Review or propose limits for an exact saved baseline. Limits do not enable Governance enforcement or provider actions." action={<button data-help-id="governance.execution-limits.entry" type="button" className="btn-secondary" onClick={onOpenExecutionLimits}>Review execution limits preview</button>} />}
      <ActionRow title="Workspace access" detail="Review the current plan, verified allowance, and desktop access." action={<button type="button" className="btn-secondary" onClick={() => onOpenSection("plan")}>Review plan</button>} />
    </section>
    </div>
    <div className="studio-settings-overview-column">
    {identity.kind === "desktop_session" && <WorkspaceAccessOverview access={access} onOpenPermissions={() => onOpenSection("permissions")} />}
    <section className="studio-settings-overview-links" aria-label="Approval policy">
      <h2>Approval policy</h2>
      <ActionRow title="Organization governance" detail="Review roles, policy proposals and independent approvals in the browser." action={<WebButton href="/control/governance" label="Open governance" />} />
    </section>
    <section className="studio-settings-overview-links" aria-label="Notifications">
      <h2>Notifications</h2>
      {preferenceReadFailed && <p role="alert" className="studio-settings-preference-issue">{preferenceReadIssue}</p>}
      <NotificationPreference prefs={prefs} onSave={onSave} preferencesLocked={preferencesLocked}/>
      <LockedRow title="Resume observation after restart" detail="Durable operation IDs are reconciled with the service after the app starts again." />
    </section>
    <section className="studio-settings-overview-links" aria-label="About this app">
      <h2>About this app</h2>
      <InfoRow label="Installed version" value={installedVersion === undefined ? "Checking…" : installedVersion ?? "Unavailable"} mono />
      {managedPolicy?.kind === "ok" && managedPolicy.policy.managedBy && <InfoRow label="Managed by" value={managedPolicy.policy.managedBy} />}
      {managedPolicy?.kind === "ok" && managedPolicy.policy.serverUrl && <InfoRow label="V19 server" value={managedPolicy.policy.serverUrl} />}
      {managedPolicy?.kind === "ok" && managedPolicy.policy.companySignIn && <InfoRow label="Sign-in" value="Company sign-in, set by your organization" />}
      {managedPolicy?.kind === "ok" && !managedPolicy.policy.updateNotices
        ? <InfoRow label="Desktop updates" value="Handled by your organization" />
        : <><LatestReleaseRow installedVersion={installedVersion} />
      {DESKTOP_DISTRIBUTION === "microsoft_store"
        ? <InfoRow label="Desktop updates" value="Installed from the Microsoft Store, which installs updates" />
        : <ActionRow title="Desktop updates" detail="Website deployments do not replace this installed app. Review a verified desktop release before upgrading." action={<button data-help-id="settings.workspace.desktop-release-review" type="button" onClick={() => void reviewReleases()} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 hover:bg-white/6">Review releases<ChevronRight className="h-3.5 w-3.5" /></button>} />}</>}
    </section>
    {releasePageError && <p role="alert" className="mt-2 text-xs leading-5 text-zinc-400">The download page could not be opened. Visit visionxixlabs.com/download in your browser.</p>}
    </div>
  </div>;
}

const notificationTestStatus: Record<NotificationRequestResult, string> = {
  requested: "Test requested. Check your system notifications.",
  disabled: "System notifications are turned off.",
  denied: "Allow notifications for V19 in system settings, then retry.",
  unavailable: "Could not request a test notification on this device.",
};

function NotificationPreference({prefs, onSave, preferencesLocked}: PreferenceSectionProps) {
  const [result, setResult] = useState<NotificationRequestResult>();
  const [testing, setTesting] = useState(false);
  const inFlight = useRef(false);
  const enabled = prefs?.notifications_enabled ?? false;
  async function testNotification() {
    if (!enabled || preferencesLocked || inFlight.current) return;
    inFlight.current = true;
    setTesting(true);
    setResult(undefined);
    try {
      setResult(await notifyResult({title: DESKTOP_PRODUCT_NAME, body: "V19 test notification."}));
    } finally {
      inFlight.current = false;
      setTesting(false);
    }
  }
  return <div className="studio-settings-notification">
    <ToggleRow title="System notifications" detail={`${enabled ? "On" : "Off"}: V19 ${enabled ? "notifies" : "won't notify"} you when an approval or deployment needs attention. Your operating system also has to allow V19 to show notifications; Test checks both.`}
      enabled={enabled} disabled={preferencesLocked || !prefs || testing}
      onToggle={() => {
        setResult(undefined);
        if (prefs) void onSave({...prefs, notifications_enabled: !enabled});
      }}
      action={<button data-help-id="settings.workspace.notification-test" type="button"
        className="btn-secondary" disabled={preferencesLocked || !enabled} aria-disabled={testing}
        onClick={() => void testNotification()}>Test</button>}/>
    {!enabled && <p className="studio-settings-notification-status">Turn notifications on to send a test.</p>}
    {enabled && <p className="studio-settings-notification-status" role="status">
      {testing ? "Requesting a test notification…" : result ? notificationTestStatus[result] : ""}
    </p>}
  </div>;
}

/** What a production branch policy still lacks, or null when it has a prior environment, a merged PR and passing tests. */
export function productionPolicyGaps(priorEnvironmentId: string, requirePrLink: boolean, requireTestsPassing: boolean): string | null {
  const missing = [!priorEnvironmentId && "a prior environment", !requirePrLink && "a merged pull request", !requireTestsPassing && "passing tests"].filter(Boolean) as string[];
  if (!missing.length) return null;
  return `Production also needs ${missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`}.`;
}

export function WorkspaceNameFact({name, canRename}: {name?: string; canRename: boolean}) {
  const [current, setCurrent] = useState(name ?? "");
  const [draft, setDraft] = useState(name ?? "");
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<{tone: "ok" | "error"; text: string}>();
  const [saving, setSaving] = useState(false);
  async function save() {
    const value = draft.replace(/\s+/g, " ").trim();
    if (value.length < 2 || value.length > 80) { setStatus({tone: "error", text: "Use 2 to 80 characters for the workspace name."}); return; }
    setSaving(true); setStatus(undefined);
    const result = await desktopClient.renameWorkspace(value);
    setSaving(false);
    if (!result.ok) { setStatus({tone: "error", text: humanError(result.error, "The workspace name could not be saved. Try again.")}); return; }
    setCurrent(result.data.name); setDraft(result.data.name); setEditing(false);
    setStatus({tone: "ok", text: "Workspace renamed. Members see the new name the next time their app checks access."});
  }
  return <div><dt>Workspace name</dt><dd>
    {editing ? <span className="flex flex-wrap items-center gap-2">
      <input aria-label="Workspace name" value={draft} maxLength={80} onChange={event => setDraft(event.target.value)} className="rounded border border-white/10 bg-transparent px-2 py-1 text-sm" />
      <button type="button" disabled={saving} onClick={() => void save()} className="rounded border border-white/15 px-2 py-1 text-xs">{saving ? "Saving…" : "Save name"}</button>
      <button type="button" disabled={saving} onClick={() => { setEditing(false); setDraft(current); setStatus(undefined); }} className="px-2 py-1 text-xs text-zinc-400">Cancel</button>
    </span> : <span className="flex flex-wrap items-center gap-2">
      <span>{current || "Not named yet"}</span>
      {canRename && <button type="button" onClick={() => setEditing(true)} className="rounded border border-white/15 px-2 py-1 text-xs">{current ? "Rename" : "Name this workspace"}</button>}
    </span>}
    {status && <span role={status.tone === "error" ? "alert" : "status"} className={`mt-1 block text-xs ${status.tone === "error" ? "text-red-300" : "text-zinc-400"}`}>{status.text}</span>}
  </dd></div>;
}

function WorkspaceIdFact({id}: {id: string}) {
  const [status, setStatus] = useState<"copied" | "unavailable">();
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);

  async function copyWorkspaceId() {
    const current = ++request.current;
    setStatus(undefined);
    try {
      await navigator.clipboard.writeText(id);
      if (request.current === current) setStatus("copied");
    } catch {
      if (request.current === current) setStatus("unavailable");
    }
  }

  return <div>
    <dt>Workspace ID</dt>
    <dd className="studio-settings-workspace-id">
      <span>{id}</span>
      <button type="button" aria-label="Copy workspace ID" title="Copy workspace ID" onClick={() => void copyWorkspaceId()}>
        <Copy size={13} aria-hidden="true" />
      </button>
      {status === "copied" && <p role="status">Workspace ID copied.</p>}
      {status === "unavailable" && <>
        <p role="status">Clipboard unavailable. Select the workspace ID to copy it manually.</p>
        <input type="text" aria-label="Workspace ID for manual copy" readOnly value={id} onFocus={event => event.currentTarget.select()} />
      </>}
    </dd>
  </div>;
}

type MembershipRead = { currentUserId: string; currentRole: string | null; capabilities: string[]; members: WorkspaceMember[] };

function manageMembership(read: MembershipRead | null | undefined) {
  if (!read?.capabilities?.includes("members:manage")) return undefined;
  const self = read.members.find(member => member.userId === read.currentUserId);
  return self?.acceptedAt && self.updatedAt ? self : undefined;
}

async function openWorkspaceMemberCockpit(organizationId: string, expectedUserId: string, owns: () => boolean) {
  if (!owns()) return false;
  const fresh = await desktopClient.listWorkspaceMembers();
  if (!owns() || !fresh.ok || fresh.data.currentUserId !== expectedUserId) return false;
  const currentMember = manageMembership(fresh.data);
  const now = Date.now();
  const hint = currentMember && parseBrowserNavigationIntent({
    destination: "members", expectedUserId, organizationId, membershipAcceptedAt: currentMember.acceptedAt,
    membershipUpdatedAt: currentMember.updatedAt, issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 300_000).toISOString(),
  }, now);
  if (!hint || !owns()) return false;
  // The browser rechecks authentication and the exact workspace and membership.
  await open(`${cockpitOrigin()}${browserNavigationIntentPath(hint)}`);
  return true;
}

function useWorkspaceAccessOverview(identity: VerifiedDesktopIdentity) {
  const paired = identity.kind === "desktop_session";
  const config = paired ? desktopClient.config : null;
  const revision = paired ? desktopClient.getContextRevision() : null;
  const {organizationId, userId} = identity;
  const scope = useMemo(() => ({config, revision, organizationId, userId}), [config, revision, organizationId, userId]);
  const activeScope = useRef<typeof scope | null>(scope);
  activeScope.current = scope;
  const [read, setRead] = useState<{scope: typeof scope; data: MembershipRead | null}>();
  const [attempt, setAttempt] = useState(0);
  const [opening, setOpening] = useState<typeof scope | null>(null);
  const [inviteError, setInviteError] = useState<typeof scope | null>(null);
  const inviteFlight = useRef<typeof scope | null>(null);
  const memberReadFlight = useRef<typeof scope | null>(null);
  const inviteStatus = useRef<HTMLParagraphElement>(null);
  const current = paired && read?.scope === scope ? read.data : undefined;
  const members = current === null ? null : current?.members;
  const self = manageMembership(current);
  useEffect(() => {
    if (!paired) return;
    activeScope.current = scope;
    const ownsRead = () => activeScope.current === scope && config === desktopClient.config && revision === desktopClient.getContextRevision();
    let current = true;
    memberReadFlight.current = scope;
    void desktopClient.listWorkspaceMembers().then(result => {
      if (!current || !ownsRead()) return;
      setRead({scope, data: result.ok && (!userId || result.data.currentUserId === userId) ? result.data : null});
    }).catch(() => {
      if (current && ownsRead()) setRead({scope, data: null});
    }).finally(() => {
      if (current && memberReadFlight.current === scope) memberReadFlight.current = null;
    });
    return () => {
      current = false;
      if (memberReadFlight.current === scope) memberReadFlight.current = null;
      if (activeScope.current === scope) activeScope.current = null;
    };
  }, [scope, config, revision, userId, attempt, paired]);

  useEffect(() => {
    if (inviteError === scope && document.activeElement === document.body) inviteStatus.current?.focus();
  }, [inviteError, scope]);

  async function inviteMember() {
    if (!self || !current || inviteFlight.current === scope) return;
    const owns = () => activeScope.current === scope && config === desktopClient.config && revision === desktopClient.getContextRevision();
    if (!owns()) return;
    inviteFlight.current = scope;
    setOpening(scope);
    setInviteError(null);
    function refuse() {
      if (!owns()) return;
      setRead({scope, data: null});
      setInviteError(scope);
    }
    try {
      if (!await openWorkspaceMemberCockpit(organizationId, current.currentUserId, owns)) refuse();
    } catch {
      refuse();
    } finally {
      if (inviteFlight.current === scope) inviteFlight.current = null;
      if (owns()) setOpening(null);
    }
  }

  const refreshMembers = useCallback(() => {
    if (!paired || activeScope.current !== scope || config !== desktopClient.config ||
      revision !== desktopClient.getContextRevision() || memberReadFlight.current === scope ||
      inviteFlight.current === scope) return false;
    memberReadFlight.current = scope;
    setRead(undefined);
    setInviteError(null);
    setAttempt(value => value + 1);
    return true;
  }, [paired, scope, config, revision]);

  return {members, canInvite: Boolean(self), opening: opening === scope,
    inviteFailed: inviteError === scope, inviteStatus, inviteMember, refreshMembers};
}

function WorkspaceAccessOverview({ access, onOpenPermissions }: {
  access: ReturnType<typeof useWorkspaceAccessOverview>;
  onOpenPermissions: () => void;
}) {
  const {members, canInvite, opening, inviteFailed, inviteStatus, inviteMember, refreshMembers} = access;
  const heading = useRef<HTMLHeadingElement>(null);
  const inviteButton = useRef<HTMLButtonElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const refreshDirectory = useCallback(() => {
    if (refreshMembers() &&
      (document.activeElement === inviteButton.current || document.activeElement === refreshButton.current)) {
      heading.current?.focus({preventScroll: true});
    }
  }, [refreshMembers]);
  useEffect(() => {
    window.addEventListener("focus", refreshDirectory);
    return () => window.removeEventListener("focus", refreshDirectory);
  }, [refreshDirectory]);
  return <section className="studio-settings-access" aria-labelledby="settings-access-heading">
    <div className="studio-settings-access-header">
      <h2 ref={heading} id="settings-access-heading" tabIndex={-1}>Access &amp; roles</h2>
      {canInvite && <button ref={inviteButton} type="button" className="btn-secondary" aria-disabled={opening} onClick={() => void inviteMember()}>
        <Plus size={14} aria-hidden="true"/>{opening ? "Opening…" : "Invite member"}
      </button>}
    </div>
    {members?.length ? <ul>
      {members.slice(0, 3).map(member => {
        const name = member.displayName?.trim() || member.email;
        const initials = name.split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();
        const role = member.role === "owner" ? "Workspace owner" : ROLE_OPTIONS.find(option => option.value === member.role)?.label;
        const accepted = member.acceptedAt ? new Date(member.acceptedAt) : null;
        return <li key={member.userId}>
          <span className="studio-settings-member-avatar" aria-hidden="true">{initials}</span>
          <span className="studio-settings-member-name">
            <span>{name}</span>
            {accepted && Number.isFinite(accepted.getTime()) && <small>Accepted <time dateTime={accepted.toISOString()}>{accepted.toLocaleDateString()}</time></small>}
          </span>
          <span className="studio-settings-member-role">{role ?? "Role unavailable"}</span>
        </li>;
      })}
    </ul> : <p className="studio-settings-access-status" role="status">{
      members === undefined ? "Loading workspace members…" :
      members === null ? "Workspace members are unavailable." : "No workspace members were returned."
    }</p>}
    {inviteFailed && <p ref={inviteStatus} tabIndex={-1} role="alert" className="studio-settings-access-status">
      The workspace invitation page could not be verified. Refresh members to try again.
    </p>}
    <div className="studio-settings-access-footer">
      {members && members.length > 0 && <p className="studio-settings-member-count">
        {members.length} accepted {members.length === 1 ? "member" : "members"}
      </p>}
      {members === null && <button ref={refreshButton} type="button" className="btn-secondary" onClick={refreshDirectory}>Refresh members</button>}
      <button data-help-id="settings.workspace.overview-permissions" type="button" className="btn-secondary"
        onClick={onOpenPermissions}>View permissions</button>
    </div>
  </section>;
}

function ProfileSection({ identity, prefs, onSave, preferencesLocked, onRequestSignOut }: PreferenceSectionProps & { identity: VerifiedDesktopIdentity; onRequestSignOut: () => void }) {
  const email = identity.email ?? (identity.kind === "api_key" ? "Administrator credential" : "Not available");
  const shownEmail = prefs?.hide_email && email.includes("@") ? email.replace(/^(.{2}).*(@.*)$/, "$1••••$2") : email;
  return <div>
    <SectionHeading title="Profile" detail="Account & session identity details are provided by the authenticated web account and cannot be silently changed by the desktop app." />
    <Group label="Verified identity">
      <InfoRow label="Name" value={identity.displayName ?? "Not provided"} />
      <InfoRow label="Email" value={shownEmail} />
      <InfoRow label="Workspace" value={identity.organizationId} mono />
      <InfoRow label="Authentication" value={identity.kind === "desktop_session" ? "Browser-authorized desktop session" : "Enterprise recovery credential"} />
      <ToggleRow title="Hide email address" detail="Partially mask the address in this desktop interface." enabled={prefs?.hide_email ?? false} disabled={preferencesLocked || !prefs} onToggle={() => prefs && void onSave({ ...prefs, hide_email: !prefs.hide_email })} />
    </Group>
    <div className="mt-5 flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/2 p-4">
      <div><p className="text-sm text-zinc-200">Log out on this device</p><p className="mt-1 text-xs text-zinc-500">Removes the local credential from the operating-system vault.</p></div>
      <button data-help-id="settings.workspace.sign-out-open" type="button" onClick={onRequestSignOut} className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 hover:bg-white/6"><LogOut className="h-3.5 w-3.5" />Log out</button>
    </div>
  </div>;
}

function AppearanceSection({ prefs, onSave, preferencesLocked }: PreferenceSectionProps) {
  return <div>
    <SectionHeading title="Appearance" detail="These choices are stored locally and applied immediately across the installed app." />
    <Group label="Theme">
      <SelectRow title="Theme" detail="Choose a light or dark workspace, or follow your Mac appearance." value={prefs?.theme ?? "dark"} disabled={preferencesLocked || !prefs} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "system", label: "System" }]} onChange={(value) => prefs && void onSave({ ...prefs, theme: value as DesktopPreferences["theme"] })} />
      <SelectRow title="Interface density" detail="Compact reduces global type and control spacing." value={prefs?.interface_density ?? "comfortable"} disabled={preferencesLocked || !prefs} options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} onChange={(value) => prefs && void onSave({ ...prefs, interface_density: value as DesktopPreferences["interface_density"] })} />
    </Group>
    <Group label="Accessibility">
      <ToggleRow title="Reduce motion" detail="Minimizes non-essential interface animation." enabled={prefs?.reduce_motion ?? false} disabled={preferencesLocked || !prefs} onToggle={() => prefs && void onSave({ ...prefs, reduce_motion: !prefs.reduce_motion })} />
      <ToggleRow title="High contrast" detail="Increases contrast across the application surface." enabled={prefs?.high_contrast ?? false} disabled={preferencesLocked || !prefs} onToggle={() => prefs && void onSave({ ...prefs, high_contrast: !prefs.high_contrast })} />
    </Group>
  </div>;
}

function StandalonePlanSection({ identity }: { identity: VerifiedDesktopIdentity }) {
  const revision = useSyncExternalStore(desktopClient.subscribeContext, desktopClient.getContextRevision, desktopClient.getContextRevision);
  const read = useDesktopUsage(identity.organizationId, desktopClient.config, revision);
  return <PlanSection identity={identity} read={read} />;
}

function PlanSection({ identity, read }: { identity: VerifiedDesktopIdentity; read: DesktopUsageRead }) {
  const { usage, verifiedAt, error: usageError, loading, refresh } = read;
  const snapshot = usage?.billingSnapshot;
  const legacy = Boolean(usage && !snapshot);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const access = identity.access;
  async function openBillingPortal() {
    setOpening(true); setError(null);
    try {
      const result = await desktopClient.desktopBillingPortal();
      if (!result.ok) throw new Error(humanError(result.error, "The billing portal could not be opened."));
      const destination = new URL(result.data.url);
      if (destination.protocol !== "https:" || !(destination.hostname === "stripe.com" || destination.hostname.endsWith(".stripe.com"))) throw new Error("The billing service returned an unexpected destination.");
      await open(destination.toString());
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The billing portal could not be opened."); }
    finally { setOpening(false); }
  }
  const isNoPlan = access.billingStatus === "no_plan";
  const isNoChargeAccess = access.allowed && !isNoPlan && (
    (access.planTier === "pilot" && access.billingStatus === "active") ||
    (access.planTier === "trial" && access.billingStatus === "trialing")
  );
  const accessModel = isNoPlan ? "No subscription" : isNoChargeAccess
    ? access.planTier === "trial" ? "No-charge trial" : "No-charge pilot"
    : access.planTier;
  return <div>
    <SectionHeading title="Access & usage" detail="Current plan and AI allowance come from the same billing service as the web cockpit." />
    <div className="mb-4 flex items-center justify-between gap-4 text-xs text-zinc-500"><span>Changes made in the cockpit refresh when this window regains focus.</span><button data-help-id="settings.workspace.usage-refresh" type="button" disabled={loading} onClick={refresh} className="shrink-0 text-zinc-200 underline disabled:opacity-40">Refresh plan and usage</button></div>
    {verifiedAt !== undefined && <p className="mb-4 text-xs text-zinc-400">Last checked <time dateTime={new Date(verifiedAt).toISOString()}>{new Date(verifiedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time></p>}
    <div className="grid gap-4 sm:grid-cols-2">
      {snapshot ? <>
        <SummaryCard label="Workspace plan" value={snapshot.plan.available?snapshot.plan.label:"Unavailable"} detail={snapshot.plan.available?snapshot.plan.status.replaceAll("_"," "):"Current subscription state could not be verified"}/>
        <SummaryCard label="Desktop access" value={access.allowed?"Active":access.title} detail={access.message}/>
      </> : legacy ? <>
        <SummaryCard label="Access model" value={accessModel} detail={access.title} />
        <SummaryCard label="Access state" value={isNoPlan ? "No plan" : isNoChargeAccess ? "Active" : access.billingStatus.replaceAll("_", " ")} detail={isNoPlan ? "Being signed in doesn't mean you have a trial or paid plan" : isNoChargeAccess ? "Provisioned for this workspace; no billing setup is required" : access.currentPeriodEndsAt ? `Period ends ${new Date(access.currentPeriodEndsAt).toLocaleDateString()}` : "Managed by your workspace agreement"} />
      </> : <>
        <SummaryCard label="Workspace plan" value={usageError?"Unavailable":"Verifying…"} detail="A current subscription is shown only after the billing service responds"/>
        <SummaryCard label="Desktop access" value={access.allowed?"Active":access.title} detail={access.message}/>
      </>}
    </div>
    <div className="mt-5 rounded-xl border border-white/[0.07] bg-white/2.5 p-5">
      {snapshot ? <>
        <p className="text-sm text-zinc-200">{snapshot.plan.available?`${snapshot.plan.label} workspace plan`:"Billing verification unavailable"}</p>
        <p className="mt-1 text-xs leading-5 text-zinc-500">Billing records and verified credits are shared with the cockpit. A balance is not permission to run an Agent or bypass approvals.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button data-help-id="settings.workspace.billing-cockpit-current" type="button" onClick={()=>void open(`${cockpitOrigin()}/control/usage-billing`).catch(()=>setError("The billing cockpit could not be opened."))} className="text-xs text-zinc-200 underline">View billing in cockpit</button>
          {snapshot.plan.available&&snapshot.plan.hasCustomer&&snapshot.canManageBilling&&(identity.role==="owner"||identity.role==="admin")&&<button data-help-id="settings.workspace.billing-portal-current" type="button" disabled={opening} onClick={()=>void openBillingPortal()} className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-black disabled:opacity-50">{opening?"Opening…":"Open billing"}</button>}
        </div>
        {error&&<p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
      </> : !legacy ? <div>
        <p className="text-sm text-zinc-200">{usageError?"Billing verification unavailable":"Verifying current plan and usage…"}</p>
        <button data-help-id="settings.workspace.billing-cockpit-legacy" type="button" onClick={()=>void open(`${cockpitOrigin()}/control/usage-billing`).catch(()=>setError("The billing cockpit could not be opened."))} className="mt-3 text-xs text-zinc-200 underline">View billing in cockpit</button>
        {error&&<p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
      </div> : isNoPlan ? (
        <div>
          <p className="text-sm text-zinc-200">No subscription is attached to this workspace</p>
          <p className="mt-1 max-w-xl text-xs leading-5 text-zinc-500">{access.allowed ? "Identity sign-in is active." : "Check the service sign-in status."} This status alone doesn't confirm a trial, pilot or paid plan.</p>
        </div>
      ) : isNoChargeAccess ? (
        <div>
          <p className="text-sm text-zinc-200">{access.planTier === "trial" ? "Trial access is active" : "Pilot access is active"}</p>
          <p className="mt-1 max-w-xl text-xs leading-5 text-zinc-500">This workspace has approved no-charge access. No card, Stripe customer, or checkout is needed, and production safeguards remain enforced.</p>
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-5"><div><p className="text-sm text-zinc-200">Manage billing securely</p><p className="mt-1 max-w-xl text-xs leading-5 text-zinc-500">A short-lived portal session opens in Stripe. Card data is never collected by this app.</p></div><button data-help-id="settings.workspace.billing-portal-legacy" type="button" disabled={opening||(identity.role!=="owner"&&identity.role!=="admin")} onClick={() => void openBillingPortal()} className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-black disabled:opacity-50">{opening ? "Opening…" : "Open billing"}</button></div>
          {error && <p role="alert" className="mt-4 text-xs text-red-300">{error}</p>}
          <p className="mt-4 border-t border-white/6 pt-4 text-[11px] leading-5 text-zinc-400">A return from Checkout does not grant access by itself. Verified subscription state remains authoritative.</p>
        </>
      )}
    </div>
    {usage&&!snapshot&&<p role="status" className="mt-4 text-xs leading-5 text-amber-200">This service version does not report the current plan or allowance. Review them in the cockpit; the access label above is not a current subscription receipt.</p>}
    <UsageSummaryCard usage={usage} error={usageError}/>
  </div>;
}

function UsageSummaryCard({usage,error}:{usage:DesktopUsageSummary|null;error:string|null}) {
  const allowance=usage?.billingSnapshot?.allowance;
  const budget = usage?.billingSnapshot?.budget;
  const limit = budget?.available ? budget.limit : null;
  const money=(cents:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(cents/100);
  return (
    <div className="mt-6">
      <p className="mb-2 text-xs text-zinc-500">AI usage this month{usage ? ` (${usage.periodMonth})` : ""}</p>
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      {!usage && !error && <p className="text-xs text-zinc-400">Loading…</p>}
      {allowance&&<div className="mb-4 grid gap-4 sm:grid-cols-2">
        <SummaryCard label="AI allowance remaining" value={allowance.available?money(allowance.includedRemainingCents):"Unavailable"} detail={allowance.available?`${money(allowance.poolCents)} current account allowance · ${money(allowance.heldCents)} held for unresolved requests`:"No zero balance is inferred when the credit service is unavailable"}/>
        <SummaryCard label="Applied paid top-ups" value={allowance.available?money(allowance.addOnCents):"Unavailable"} detail="Only verified paid records increase available credits"/>
      </div>}
      {budget && <div className="mb-4">
        <SummaryCard
          label="Monthly workspace AI budget"
          value={limit ? `${money(limit.remainingCents)} remaining` : budget.available ? "No limit set" : "Unavailable"}
          detail={limit ? `${money(limit.monthlyLimitCents)} monthly limit · Separate from prepaid credits`
            : budget.available ? "Prepaid credits still limit AI usage." : "The workspace AI budget could not be verified."}
        />
        {limit?.warningReached && <p className="studio-billing-warning mt-2 text-xs">Budget warning threshold reached.</p>}
      </div>}
      {usage && (
        <div className="grid gap-4 sm:grid-cols-3">
          <SummaryCard label="AI invocations" value={usage.aiInvocationCount.toLocaleString()} detail="Agent + automation calls this billing period" />
          <SummaryCard label="Tokens" value={`${(usage.aiInputTokens + usage.aiOutputTokens).toLocaleString()}`} detail={`${usage.aiInputTokens.toLocaleString()} in / ${usage.aiOutputTokens.toLocaleString()} out`} />
          <SummaryCard label="Attributed cost" value={`$${(usage.aiCostCents / 100).toFixed(2)}`} detail="VisionXIXLabs cost, not necessarily billed to you" />
        </div>
      )}
    </div>
  );
}

function AgentsSection({ prefs, onSave, preferencesLocked }: PreferenceSectionProps) {
  return <div>
    <SectionHeading title="Agents" detail="Conversation behavior is local. Authorization and production safety remain service enforced." />
    <AgentKeyCheck />
    <Group label="Conversation">
      <ToggleRow title="Submit with ⌘ / Ctrl + Enter" detail="Use Command–Enter on Mac or Ctrl–Enter on Windows/Linux to send. Enter adds a new line; Shift–Enter always adds a new line." enabled={prefs?.submit_with_command_enter ?? false} disabled={preferencesLocked || !prefs} onToggle={() => prefs && void onSave({ ...prefs, submit_with_command_enter: !prefs.submit_with_command_enter })} />
      <SelectRow title="Messages sent while an agent is working" detail="Queue waits for the current operation; Interrupt asks the agent to stop at the next safe boundary." value={prefs?.new_message_behavior ?? "queue"} disabled={preferencesLocked || !prefs} options={[{ value: "queue", label: "Queue" }, { value: "interrupt", label: "Interrupt" }]} onChange={(value) => prefs && void onSave({ ...prefs, new_message_behavior: value as DesktopPreferences["new_message_behavior"] })} />
      <LockedRow title="Confirm consequential actions" detail="Merge, release, workflow dispatch, environment approval, rollback, and closure require policy checks." />
      <LockedRow title="External-file protection" detail="The customer workspace cannot write outside its approved application scope." />
    </Group>
    <ActionRow title="Workspace Agent policy" detail="Review organization-controlled Agent enablement and allowed tools. Desktop settings do not grant execution authority." action={<WebButton href="/control/ai-agents" label="Open Agent governance" />} />
    <Group label="Specialized Agent profiles">
      {AGENT_PROFILES.map(profile => <div key={profile.id} className="border-b border-white/5 px-4 py-3 last:border-0"><p className="text-xs text-zinc-200">{profile.label}</p><p className="mt-1 text-xs text-zinc-500">{profile.description}</p></div>)}
    </Group>
    <p className="mb-3 text-xs text-zinc-500">Profiles narrow the current workspace tool policy. They do not grant credentials, bypass approval or start independent background workers.</p>
    <WebButton href="/control/ai-agents" label="Manage workspace tool permissions" standalone />
    <Notice title="Execution controls are organization policy" detail="Run mode, allowlists, connector permissions, and approval thresholds are managed by the service. The desktop app does not offer local switches that could weaken them." />
  </div>;
}

const ROLE_OPTIONS: Array<{ value: Exclude<WorkspaceMember["role"], "owner">; label: string }> = [
  { value: "admin", label: "Admin" },
  { value: "operator", label: "Operator" },
  { value: "security_reviewer", label: "Security reviewer" },
  { value: "finance_viewer", label: "Finance viewer" },
  { value: "read_only", label: "Read only" },
];

const ROLE_SUMMARIES: Record<WorkspaceMember["role"], string> = {
  owner: "All controls, including admins and emergency production bypass.",
  admin: "Manage policy, integrations, members, GitHub changes, and deployments.",
  operator: "Runs deployments that are already approved, opens branches and pull requests, and runs scans. Approves deploys only when named in an approver group; cannot manage billing or members.",
  security_reviewer: "Read evidence and approve or reject Agent actions; cannot deploy or change code.",
  finance_viewer: "Read workspace access and usage only.",
  read_only: "Read workspace and repository context; no changes or execution.",
};

function PermissionsSection({ identity }: { identity: VerifiedDesktopIdentity }) {
  const context = desktopClient.config;
  const {organizationId, userId} = identity;
  const revision = desktopClient.getContextRevision();
  const identityScope = JSON.stringify([organizationId, userId, identity.kind, identity.role, identity.capabilities]);
  const scope = useMemo(() => ({ context, organizationId, revision }), [context, identityScope, revision]);
  const activeScope = useRef<typeof scope | null>(scope);
  activeScope.current = scope;
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ scope: typeof scope; data: MembershipRead | null; error: string | null } | null>(null);
  const [saving, setSaving] = useState<{ scope: typeof scope; userId: string } | null>(null);
  const current = read?.scope === scope ? read : null;
  const members = current?.data?.members ?? null;
  const currentUserId = current?.data?.currentUserId ?? null;
  const error = current?.error ?? null;
  const savingUserId = saving?.scope === scope ? saving.userId : null;
  const [openingBrowser, setOpeningBrowser] = useState<typeof scope | null>(null);
  const browserOpenInFlight = useRef<typeof scope | null>(null);
  const ownMember = manageMembership(current?.data);
  const canManage = current?.data?.capabilities.includes("members:manage") ?? false;
  const load = useCallback(() => setAttempt(value => value + 1), []);

  useEffect(() => {
    let alive = true;
    setRead({ scope, data: null, error: null });
    void desktopClient.listWorkspaceMembers().then(result => {
      if (!alive || activeScope.current !== scope || desktopClient.config !== context || desktopClient.getContextRevision() !== revision) return;
      if (result.ok && userId && result.data.currentUserId !== userId) {
        setRead({ scope, data: null, error: "Workspace permissions could not be verified. Refresh to try again." });
        return;
      }
      setRead({ scope, data: result.ok ? result.data : null, error: result.ok ? null : result.error });
    }).catch(() => {
      if (alive && activeScope.current === scope && desktopClient.config === context && desktopClient.getContextRevision() === revision)
        setRead({ scope, data: null, error: "Workspace permissions could not be verified. Refresh to try again." });
    });
    window.addEventListener("focus", load);
    const unsubscribe = desktopClient.subscribeContext?.(load);
    return () => { alive = false; window.removeEventListener("focus", load); unsubscribe?.(); };
  }, [scope, context, revision, attempt, load, userId]);
  useEffect(() => { activeScope.current = scope; return () => { if (activeScope.current === scope) activeScope.current = null; }; }, [scope]);

  async function manageInCockpit() {
    if (!ownMember || !current?.data || browserOpenInFlight.current === scope) return;
    const owns = () => activeScope.current === scope && desktopClient.config === context && desktopClient.getContextRevision() === revision;
    if (!owns()) return;
    browserOpenInFlight.current = scope;
    setOpeningBrowser(scope);
    function refuse() {
      if (owns()) setRead({ scope, data: null, error: "Browser navigation could not be confirmed. Refresh Permissions before trying again." });
    }
    try {
      if (!await openWorkspaceMemberCockpit(organizationId, current.data.currentUserId, owns)) refuse();
    } catch {
      refuse();
    } finally {
      if (browserOpenInFlight.current === scope) browserOpenInFlight.current = null;
      if (owns()) setOpeningBrowser(null);
    }
  }

  const [pendingRole, setPendingRole] = useState<{ userId: string; role: Exclude<WorkspaceMember["role"], "owner"> } | null>(null);
  const [roleSaved, setRoleSaved] = useState<string | null>(null);
  async function changeRole(userId: string, role: Exclude<WorkspaceMember["role"], "owner">) {
    setPendingRole(null); setRoleSaved(null);
    if (!canManage || savingUserId || desktopClient.config !== context || desktopClient.getContextRevision() !== revision) return;
    setSaving({ scope, userId });
    try {
      const result = await desktopClient.updateWorkspaceMemberRole(userId, role);
      if (activeScope.current !== scope || desktopClient.config !== context || desktopClient.getContextRevision() !== revision) return;
      setSaving(null);
      // Keep the member list visible; show why the change was refused next to it.
      if (!result.ok) { setRead((prev) => ({ scope, data: prev?.scope === scope ? prev.data : null, error: humanError(result.error, "Workspace role could not be updated. Refresh before trying again.") })); return; }
      const who = members?.find((m) => m.userId === userId);
      setRoleSaved(`Saved: ${who?.displayName || who?.email || "the member"} is now ${role.replaceAll("_", " ")}.`);
      load();
    } catch {
      if (activeScope.current === scope && desktopClient.config === context && desktopClient.getContextRevision() === revision) {
        setSaving(null); setRead({ scope, data: null, error: "Workspace role could not be updated. Refresh before trying again." });
      }
    }
  }

  return <div>
    <SectionHeading title="Permissions" detail="Give people only the authority they need. Every write, approval, deployment, and emergency bypass is checked by the service." />
    <Notice title={`Your role: ${(current?.data?.currentRole ?? "unverified").replaceAll("_", " ")}`} detail="Permissions are evaluated from current workspace membership on every request. Removing or changing a role takes effect immediately." />
    {error && <p role="alert" className="mb-4 text-[12px] text-rose-300">{error}</p>}
    <button data-help-id="settings.workspace.members-refresh" type="button" onClick={load} disabled={Boolean(savingUserId)} className="mb-4 rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 disabled:opacity-50">Refresh members</button>
    {canManage && ownMember?.acceptedAt && ownMember.updatedAt && <button data-help-id="settings.workspace.members-cockpit" type="button" onClick={() => void manageInCockpit()} disabled={openingBrowser === scope || Boolean(savingUserId)} className="mb-4 ml-2 rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 disabled:opacity-50">{openingBrowser === scope ? "Opening…" : "Manage in cockpit"}</button>}
    <Group label="Workspace members">
      {members === null && !error && <ActionRow title="Loading members…" detail="Reading current workspace authority." action={null} />}
      {(members ?? []).map((member) => {
        const isCurrentUser = member.userId === currentUserId;
        const locked = !canManage || member.role === "owner" || isCurrentUser || savingUserId === member.userId;
        return <ActionRow
          key={member.userId}
          title={member.displayName || member.email}
          detail={`${member.email}${isCurrentUser ? " · You" : ""} · ${ROLE_SUMMARIES[member.role]}`}
          action={member.role === "owner"
            ? <span className="rounded-full border border-white/10 px-2.5 py-1 text-[10px] uppercase tracking-wider text-zinc-400">Owner</span>
            : <select data-help-id="settings.workspace.member-role"
                aria-label={`Role for ${member.email}`}
                value={pendingRole?.userId === member.userId ? pendingRole.role : member.role}
                disabled={locked}
                onChange={(event) => { setRoleSaved(null); setPendingRole({ userId: member.userId, role: event.target.value as Exclude<WorkspaceMember["role"], "owner"> }); }}
                className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-zinc-200 disabled:opacity-50"
              >
                {ROLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>}
        />;
      })}
      {pendingRole && (() => {
        const who = members?.find((m) => m.userId === pendingRole.userId);
        if (!who) return null;
        return <div role="group" aria-label="Confirm role change" className="flex flex-wrap items-center gap-2 px-4 py-3 text-[12px] text-zinc-200">
          <span>Change {who.displayName || who.email} from {who.role.replaceAll("_", " ")} to {pendingRole.role.replaceAll("_", " ")}? This takes effect on their next action.</span>
          <button type="button" onClick={() => void changeRole(pendingRole.userId, pendingRole.role)} disabled={Boolean(savingUserId)} className="rounded-md border border-white/15 px-2.5 py-1 text-[11px]">Change role</button>
          <button type="button" onClick={() => setPendingRole(null)} className="px-2.5 py-1 text-[11px] text-zinc-400">Cancel</button>
        </div>;
      })()}
      {roleSaved && <p role="status" className="px-4 py-2 text-[12px] text-zinc-300">{roleSaved}</p>}
    </Group>
    <Group label="Authority model">
      <ActionRow title="Read" detail="Workspace and repository context without changes." action={<span className="text-xs text-zinc-500">All accepted roles</span>} />
      <ActionRow title="Write" detail="Branch, commit, and pull-request actions. Protected by repository scope and approvals." action={<span className="text-xs text-zinc-500">Operator, Admin, Owner</span>} />
      <ActionRow title="Execute" detail="Deploy an already governed commit to its selected environment target." action={<span className="text-xs text-zinc-500">Operator, Admin, Owner</span>} />
      <ActionRow title="Production bypass" detail="Emergency-only direct production execution with a mandatory reason and permanent audit record." action={<span className="text-xs text-amber-300">Admin, Owner</span>} />
    </Group>
  </div>;
}

const PROVIDER_LABELS: Record<string, string> = {
  customer_hosted: "Customer-hosted · offline",
  openai: "OpenAI GPT",
  anthropic: "Anthropic Claude",
  github_models: "GitHub Models",
  ollama: "Ollama",
  lm_studio: "LM Studio",
  groq: "Groq",
  hugging_face: "Hugging Face",
  openrouter: "OpenRouter",
  gemini: "Google Gemini",
  cloudflare: "Cloudflare Workers AI",
  xai: "xAI",
};

function ModelsSection() {
  const [installationMode, setInstallationMode] = useState<string | undefined>(undefined);
  const [providers, setProviders] = useState<ProviderModels[] | null>(null);
  const [policy, setPolicy] = useState<ModelPolicy | null>(null);
  const [query, setQuery] = useState("");
  const [approvedOnly, setApprovedOnly] = useState(false);
  const [catalogPage, setCatalogPage] = useState(0);
  const [savingModel, setSavingModel] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const policyContext = useRef<typeof desktopClient.config | null>(null);

  useEffect(() => {
    let cancelled = false;
    policyContext.current = null;
    setSavingModel(null);
    setLoadError(null);
    setProviders(null);
    setPolicy(null);
    setInstallationMode(undefined);
    const context = desktopClient.config;
    void desktopClient.aiProviderStatus()
      .then((result) => {
        if (cancelled || context !== desktopClient.config) return;
        if (result.ok) {
          const status = normalizeAiProviderStatus(result.data);
          if (!status) {
            setProviders([]);
            setLoadError("The service returned an unsupported model configuration. Update the app or try again later.");
            return;
          }
          policyContext.current = context;
          setProviders(status.providers);
          setInstallationMode(status.installationAIMode);
          setPolicy(status.policy);
          setLoadError(null);
        } else {
          setLoadError(
            result.error === "desktop_session_required"
              ? "Your sign-in needs to refresh. Try signing out and back in."
              : "Could not load provider availability. Try again later.",
          );
        }
      })
      .catch(() => {
        if (!cancelled && context === desktopClient.config) setLoadError("Could not load provider availability. Try again later.");
      });
    return () => { cancelled = true; policyContext.current = null; };
  }, [attempt]);

  const rows = useMemo(() => {
    const listed = (providers ?? []).flatMap(provider => provider.models.map(model => ({ ...model, provider: provider.provider, available: true, managed: provider.provider === "vercel_gateway" && !isConcreteGatewayModelId(model.id) })));
    const approved = policy?.enabled && policy.allowedProviders.includes("vercel_gateway")
      ? policy.gatewaySelection?.approvedModelIds ?? (policy.modelSelections.vercel_gateway ? [policy.modelSelections.vercel_gateway] : []) : [];
    for (const id of approved) {
      if (!listed.some(model => model.provider === "vercel_gateway" && model.id === id)) listed.push({ id, label: id, tier: isConcreteGatewayModelId(id) ? "Unavailable in current catalog · removal only" : "Service-managed legacy route", provider: "vercel_gateway", available: false, managed: !isConcreteGatewayModelId(id) });
    }
    return listed.filter(model => {
      const needle = query.trim().toLowerCase();
      return (!approvedOnly || Boolean(policy && isModelApproved(policy, model.provider, model.id))) && (!needle || `${model.label} ${model.id} ${PROVIDER_LABELS[model.provider] ?? model.provider}`.toLowerCase().includes(needle));
    });
  }, [providers, query, policy, approvedOnly]);

  const safeCatalogPage = Math.min(catalogPage, Math.max(0, Math.ceil(rows.length / 50) - 1));
  const catalogOffset = safeCatalogPage * 50;
  const gatewayCatalog = providers?.find(provider => provider.provider === "vercel_gateway")?.models.map(model => model.id) ?? [];
  const gatewayApprovals = policy?.gatewaySelection?.approvedModelIds ?? (policy?.enabled && policy.allowedProviders.includes("vercel_gateway") && policy.modelSelections.vercel_gateway ? [policy.modelSelections.vercel_gateway] : []);
  const unavailableApprovalCount = gatewayApprovals.filter(id => isConcreteGatewayModelId(id) && !gatewayCatalog.includes(id)).length;
  async function removeUnavailable() {
    if (!policy || savingModel || providers === null || loadError !== null) return;
    const nextPolicy = removeUnavailableGatewayApprovals(policy, gatewayCatalog);
    if (nextPolicy) await saveModelPolicy(nextPolicy, "vercel_gateway:remove-unavailable");
  }

  async function toggleModel(provider: string, modelId: string) {
    if (!policy || savingModel) return;
    const nextPolicy = toggleApprovedModel(policy, provider, modelId);
    if (!nextPolicy) { setLoadError("Approve up to 32 concrete Gateway models. Your previous policy is unchanged."); return; }
    await saveModelPolicy(nextPolicy, `${provider}:${modelId}`);
  }
  async function makeDefault(modelId: string) {
    if (!policy || savingModel) return;
    const nextPolicy = setApprovedGatewayDefault(policy, modelId);
    if (nextPolicy) await saveModelPolicy(nextPolicy, `vercel_gateway:${modelId}`);
  }
  async function saveModelPolicy(nextPolicy: ModelPolicy, key: string) {
    const context = policyContext.current;
    const clearStalePolicy = () => { policyContext.current = null; setPolicy(null); setProviders([]); setSavingModel(null); setLoadError("Your workspace changed. Reload model settings before saving."); };
    if (!context || context !== desktopClient.config) { clearStalePolicy(); return; }
    setSavingModel(key);
    setLoadError(null);
    try {
      const result = await desktopClient.updateAiProviderPolicy(nextPolicy);
      if (context !== desktopClient.config || policyContext.current !== context) {
        if (policyContext.current === context) clearStalePolicy();
        return;
      }
      if (result.ok) {
        const status = normalizeAiProviderStatus({ providers: providers ?? [], policy: result.data.policy });
        if (status) setPolicy(status.policy);
        else setLoadError("The service returned an unsupported model configuration. Your previous selection is unchanged.");
      } else {
        setLoadError(result.error === "workspace_admin_required" ? "Only a workspace administrator can change model availability." : result.error);
      }
    } catch {
      if (context !== desktopClient.config || policyContext.current !== context) {
        if (policyContext.current === context) clearStalePolicy();
        return;
      }
      setLoadError("Could not save model availability. Try again later.");
    } finally {
      if (policyContext.current === context) setSavingModel(null);
    }
  }

  return <div>
    <SectionHeading title="Models" detail="Choose which service-configured models the Agent may use. Turning a model on updates the workspace policy immediately." />
    <div className="mt-6 overflow-hidden rounded-xl border border-white/[0.07] bg-white/2">
      <div className="border-b border-white/6 p-4">
        <label htmlFor="model-search" className="sr-only">Search models</label>
        <input data-help-id="settings.workspace.model-search" id="model-search" maxLength={200} value={query} onChange={(event) => { setQuery(event.target.value); setCatalogPage(0); }} placeholder="Add or search model" className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2.5 text-sm text-zinc-100 outline-hidden placeholder:text-zinc-400 focus:border-white/25" />
        <div className="mt-3 flex gap-2" role="group" aria-label="Model catalog filters">{[false, true].map(approved => <button data-help-id="settings.workspace.model-filter" key={String(approved)} type="button" aria-pressed={approvedOnly === approved} onClick={() => { setApprovedOnly(approved); setCatalogPage(0); }} className={`rounded-md px-2.5 py-1.5 text-[11px] ${approvedOnly === approved ? "bg-white/10 text-zinc-200" : "text-zinc-500 hover:text-zinc-300"}`}>{approved ? "Approved models" : "All models"}</button>)}</div>
        <p className="mt-2 text-[11px] text-zinc-400">{installationMode === "offline" ? "The deployment operator manages the local server and token cap. Choose one accepted model; missing or expired verification blocks calls. No cloud fallback." : "Gateway supports up to 32 approved models. Agent chat starts with the workspace default; choose another approved model in the composer. Search a model name or catalog ID, including Grok. Other providers retain one active model."}</p>
      </div>
      {installationMode === "offline" && policy?.enabled && <div className="flex justify-end border-b border-white/6 px-4 py-3"><button data-help-id="settings.workspace.model-disable-workspace-ai" type="button" disabled={Boolean(savingModel)} onClick={() => void saveModelPolicy({enabled:false,allowedProviders:[],modelSelections:{},fallbackOrder:[]}, "customer_hosted:disable")} className="text-xs text-zinc-300 underline underline-offset-2 disabled:opacity-45">Disable workspace AI</button></div>}
      {providers !== null && loadError === null && unavailableApprovalCount > 0 && <div className="flex items-center justify-between gap-3 border-b border-white/6 p-4 text-xs text-zinc-400"><p>{unavailableApprovalCount} approved Gateway model{unavailableApprovalCount === 1 ? " is" : "s are"} unavailable in the current catalog.</p><button data-help-id="settings.workspace.model-remove-unavailable" type="button" disabled={Boolean(savingModel)} onClick={() => void removeUnavailable()} className="shrink-0 text-zinc-200 underline underline-offset-2 disabled:opacity-45">Remove unavailable approvals</button></div>}
      {providers === null && loadError === null && <p className="p-4 text-sm text-zinc-500">Checking service-configured models…</p>}
      {loadError !== null && <div role="alert" className="flex items-center justify-between gap-4 p-4 text-sm text-rose-300"><p>{loadError}</p><button data-help-id="settings.workspace.model-retry" type="button" onClick={() => setAttempt((current) => current + 1)} className="shrink-0 text-xs text-zinc-300 underline underline-offset-2">Retry models</button></div>}
      {providers !== null && loadError === null && rows.length === 0 && <p className="p-4 text-sm text-zinc-500">{providers.every((provider) => provider.models.length === 0) ? installationMode === "offline" ? "No accepted local models are available. Ask the deployment operator to review verification and the workspace token budget." : "No service-configured models are available. Ask a workspace administrator to review service setup." : "No configured model matches this search."}</p>}
      {rows.slice(catalogOffset, catalogOffset + 50).map((model) => {
        const enabled = Boolean(policy && isModelApproved(policy, model.provider, model.id));
        const gatewayDefault = model.provider === "vercel_gateway" && policy?.enabled && policy.modelSelections.vercel_gateway === model.id;
        const key = `${model.provider}:${model.id}`;
        return <div key={key} className="flex items-center justify-between gap-4 border-b border-white/5.5 px-4 py-3.5 last:border-b-0">
          <div className="min-w-0"><p className="text-sm text-zinc-200">{model.label}{gatewayDefault && <span className="ml-2 text-[10px] text-zinc-300">Workspace default</span>}</p><p className="mt-0.5 text-[11px] text-zinc-400">{PROVIDER_LABELS[model.provider] ?? model.provider} · {model.provider === "customer_hosted" ? "Operator-reviewed limits" : model.managed ? "Service-managed legacy route" : model.tier}</p></div>
          <div className="flex shrink-0 items-center gap-3">
            {model.provider === "vercel_gateway" && model.available && enabled && !gatewayDefault && <button data-help-id="settings.workspace.model-make-default" type="button" aria-label={`Make ${model.label} workspace default`} disabled={Boolean(savingModel)} onClick={() => void makeDefault(model.id)} className="text-xs text-zinc-300 underline underline-offset-2 disabled:opacity-45">Make default</button>}
          <button data-help-id="settings.workspace.model-approval-toggle" type="button" role="switch" aria-checked={enabled} aria-label={model.available || model.managed ? `${enabled ? "Disable" : "Enable"} ${model.label}` : `Remove unavailable approval ${model.id}`} disabled={!policy || Boolean(savingModel) || model.provider === "vercel_gateway" && !isConcreteGatewayModelId(model.id) && !enabled} onClick={() => void toggleModel(model.provider, model.id)} className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-45 ${enabled ? "bg-emerald-500" : "bg-zinc-700"}`}>
            <span aria-hidden className={`absolute left-0 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${enabled ? "translate-x-5" : "translate-x-0.5"}`} />
          </button>
          </div>
        </div>;
      })}
      {rows.length > 50 && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/6 px-4 py-3 text-xs text-zinc-400">
        <p role="status">Showing {catalogOffset + 1}–{Math.min(catalogOffset + 50, rows.length)} of {rows.length} models. Search includes the full catalog.</p>
        <div className="flex gap-3">
          <button data-help-id="settings.workspace.model-previous" type="button" disabled={safeCatalogPage === 0} onClick={() => setCatalogPage(safeCatalogPage - 1)} className="rounded-md border border-white/10 px-3 py-1.5 hover:text-white disabled:opacity-40">Previous models</button>
          <button data-help-id="settings.workspace.model-next" type="button" disabled={catalogOffset + 50 >= rows.length} onClick={() => setCatalogPage(safeCatalogPage + 1)} className="rounded-md border border-white/10 px-3 py-1.5 hover:text-white disabled:opacity-40">Next models</button>
        </div>
      </div>}
    </div>
    {installationMode !== "offline" && policy?.enabled && <LocalV19AiPanel />}
    <p className="mt-4 text-[11px] leading-5 text-zinc-400">Removing the Gateway default promotes the first remaining approval; removing its last approval disables Gateway. Credentials remain server-managed and never reach this device. Write actions remain approval-gated regardless of model choice.</p>
  </div>;
}

function GitSection() {
  return <div>
    <SectionHeading title="Git & PRs" detail="Clone connected repositories and prepare pull requests. Repository access and branch policies remain separately permissioned." />
    <CloneRepositoryPanel />
    <CreatePullRequestPanel />
    <RepositoriesPanel />
    <BranchPoliciesPanel />
  </div>;
}

/**
 * Clones a tenant-connected repository to a local folder. The server
 * mints a short-lived, repo-scoped GitHub App installation token
 * embedded in the clone URL (POST /api/desktop/github/clone-token) —
 * this process never sees or stores a long-lived credential, and the
 * Rust side (desktop/src-tauri/src/git.rs) scrubs the token from any
 * error text before it reaches this view.
 */
function CloneRepositoryPanel() {
  const [repositoryFullName, setRepositoryFullName] = useState("");
  const [destination, setDestination] = useState("");
  const [status, setStatus] = useState<"idle" | "cloning" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [clonedPath, setClonedPath] = useState<string | null>(null);

  useEffect(() => {
    invoke<string>("default_repos_directory").then((dir) => {
      setDestination((current) => current || dir);
    }).catch(() => undefined);
  }, []);

  async function cloneRepository() {
    setStatus("cloning");
    setError(null);
    setClonedPath(null);
    try {
      const tokenResult = await desktopClient.mintGithubCloneToken({ repositoryFullName });
      if (!tokenResult.ok) throw new Error(tokenResult.error);
      const repoName = repositoryFullName.split("/")[1] ?? repositoryFullName;
      const fullDestination = `${destination.replace(/\/$/, "")}/${repoName}`;
      await invoke<string>("clone_repository", { cloneUrl: tokenResult.data.cloneUrl, destinationPath: fullDestination });
      setClonedPath(fullDestination);
      setStatus("done");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus("idle");
    }
  }

  return (
    <Group label="Clone a repository locally">
      <div className="px-4 py-3.5 space-y-3">
        <LabeledInput label="Repository" placeholder="owner/repo" value={repositoryFullName} onChange={setRepositoryFullName} />
        <LabeledInput label="Destination folder" placeholder="~/V19/repos" value={destination} onChange={setDestination} />
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.repository-clone"
            type="button"
            onClick={() => void cloneRepository()}
            disabled={status === "cloning" || !repositoryFullName.includes("/") || !destination}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50"
          >
            {status === "cloning" ? "Cloning…" : "Clone repository"}
          </button>
          {status === "done" && clonedPath && <span className="text-[12px] text-emerald-300">Cloned to {clonedPath}</span>}
        </div>
        {error && <p role="alert" className="text-[12px] text-rose-300">{error}</p>}
      </div>
    </Group>
  );
}

/**
 * Creates a branch, commits a single file to it, and opens a real pull
 * request — chained in sequence against the tenant's connected GitHub
 * installation. Each step is admin-gated and audited server-side
 * (app/api/desktop/github/{branch,commit,pull-request}/route.ts); this
 * view only orchestrates the sequence and reports exactly which step
 * succeeded if one fails partway through, rather than leaving the user
 * guessing whether anything happened.
 */
function CreatePullRequestPanel() {
  const [repositoryFullName, setRepositoryFullName] = useState("");
  const [baseBranch, setBaseBranch] = useState("main");
  const [newBranchName, setNewBranchName] = useState("");
  const [filePath, setFilePath] = useState("");
  const [fileContent, setFileContent] = useState("");
  const [commitMessage, setCommitMessage] = useState("");
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");
  const [step, setStep] = useState<"idle" | "branch" | "commit" | "pull_request" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [prUrl, setPrUrl] = useState<string | null>(null);

  const busy = step !== "idle" && step !== "done";
  const canSubmit = [repositoryFullName, baseBranch, newBranchName, filePath, fileContent, commitMessage, prTitle]
    .every((value) => value.trim().length > 0) && repositoryFullName.includes("/");

  const activeRequest = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  async function submit() {
    if (activeRequest.current || !canSubmit) return;
    activeRequest.current = true;
    const context = desktopClient.config;
    const request = { repositoryFullName, baseBranch, newBranchName, filePath, fileContent, commitMessage, prTitle, prBody };
    let phase: "branch" | "commit" | "pull_request" = "branch";
    const stillCurrent = () => {
      if (!mounted.current) return false;
      if (desktopClient.config === context) return true;
      setError("Your workspace changed. No further writes were sent. Review the branch, commit and PR state in the original workspace before starting again; the last request may already have completed.");
      return false;
    };
    const failed = () => setError(phase === "branch"
      ? "Branch creation was not confirmed. Inspect the original repository before retrying; the branch may already exist. No commit or PR request was sent."
      : phase === "commit"
        ? "The branch was created, but the commit was not confirmed. Inspect the original branch before retrying; the commit may already exist. No PR request was sent."
        : "The branch and commit succeeded, but PR creation was not confirmed. Inspect the original repository before retrying; the PR may already exist.");
    setError(null);
    setPrUrl(null);
    setStep("branch");
    try {
      const branchResult = await desktopClient.createGithubBranch({ repositoryFullName: request.repositoryFullName, baseBranch: request.baseBranch, newBranchName: request.newBranchName });
      if (!stillCurrent()) return;
      if (!branchResult.ok) { failed(); return; }
      phase = "commit";
      setStep(phase);
      const commitResult = await desktopClient.commitGithubFile({ repositoryFullName: request.repositoryFullName, branch: request.newBranchName, path: request.filePath, content: request.fileContent, message: request.commitMessage });
      if (!stillCurrent()) return;
      if (!commitResult.ok) { failed(); return; }
      phase = "pull_request";
      setStep(phase);
      const prResult = await desktopClient.openGithubPullRequest({ repositoryFullName: request.repositoryFullName, head: request.newBranchName, base: request.baseBranch, title: request.prTitle, body: request.prBody });
      if (!stillCurrent()) return;
      if (!prResult.ok) { failed(); return; }
      setPrUrl(prResult.data.htmlUrl);
    } catch {
      if (stillCurrent()) failed();
    } finally {
      activeRequest.current = false;
      if (mounted.current) setStep("idle");
    }
  }

  return (
    <Group label="Create a pull request">
      <div className="px-4 py-3.5 space-y-3">
        <LabeledInput disabled={busy} label="Repository" placeholder="owner/repo" value={repositoryFullName} onChange={setRepositoryFullName} />
        <div className="grid grid-cols-2 gap-3">
          <LabeledInput disabled={busy} label="Base branch" placeholder="main" value={baseBranch} onChange={setBaseBranch} />
          <LabeledInput disabled={busy} label="New branch name" placeholder="axiom/my-change" value={newBranchName} onChange={setNewBranchName} />
        </div>
        <LabeledInput disabled={busy} label="File path" placeholder="path/to/file.ts" value={filePath} onChange={setFilePath} />
        <LabeledTextArea disabled={busy} label="File content" value={fileContent} onChange={setFileContent} />
        <LabeledInput disabled={busy} label="Commit message" placeholder="Describe the change" value={commitMessage} onChange={setCommitMessage} />
        <LabeledInput disabled={busy} label="Pull request title" placeholder="Short summary" value={prTitle} onChange={setPrTitle} />
        <LabeledTextArea disabled={busy} label="Pull request description" value={prBody} onChange={setPrBody} />
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.pull-request-create"
            type="button"
            onClick={() => void submit()}
            disabled={!canSubmit || busy}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50"
          >
            {step === "branch" ? "Creating branch…" : step === "commit" ? "Committing file…" : step === "pull_request" ? "Opening pull request…" : "Create pull request"}
          </button>
          {prUrl && <a data-help-id="settings.workspace.pull-request-link" href={prUrl} target="_blank" rel="noreferrer" className="text-[12px] text-emerald-300 underline">View pull request on GitHub</a>}
        </div>
        {error && <p role="alert" className="text-[12px] text-rose-300 leading-5">{error}</p>}
      </div>
    </Group>
  );
}

/**
 * Environments & AWS deploy — moved here from the hosted web dashboard
 * because the service deliberately never renders live-operations pages
 * in a browser (the "downloadable app is the canonical operational
 * product" rule). Lists/creates Environment rows, configures the AWS
 * ECS deploy target per environment (role ARN never leaves this device
 * except in the POST body to the server that stores it), and triggers a
 * real deploy by dispatching the tenant's own GitHub Actions workflow.
 */
const STANDARD_ENVIRONMENTS = [
  // Slugs match the environment names deploy pipelines, the agent gateway and check reports use.
  { slug: "development", name: "Development", tier: "dev" },
  { slug: "staging", name: "Staging", tier: "stage" },
  { slug: "production", name: "Production", tier: "prod" },
];

interface EnvironmentListItem {
  id: string; slug: string; name: string; tier: string; displayOrder: number; hasApprovalPolicy: boolean; tags?: string[]; changeWindowRule?: unknown;
  /** Set when the environment belongs to an archived tenant: it takes no new deployments. */
  archivedTenant?: string | null;
}

/** What this person's current role lets them do in the environment and deploy screens. The server still decides. */
const WorkspaceAuthority = createContext<{ canAdminister: boolean; canDeploy: boolean; role?: string }>({ canAdminister: true, canDeploy: true });
export function authorityFor(identity: VerifiedDesktopIdentity) {
  const canAdminister = identity.kind === "api_key" || identity.role === "owner" || identity.role === "admin";
  return { canAdminister, canDeploy: canAdminister || identity.capabilities.includes("deploy:execute"), role: identity.role };
}
const ADMIN_ONLY = "Only workspace owners and admins can change this.";
function RoleLimitsNotice({ identity }: { identity: VerifiedDesktopIdentity }) {
  const a = authorityFor(identity);
  if (a.canAdminister) return null;
  const role = (identity.role ?? "member").replaceAll("_", " ");
  return <p role="note" className="mb-4 rounded-md border border-white/10 px-3 py-2 text-[12px] text-zinc-300">You're signed in as {role}. You can see environments{a.canDeploy ? " and deploy to them" : ""}. Only owners and admins can change environments, approvals, tags or change windows{a.canDeploy ? "" : ", and your role can't deploy"}.</p>;
}

function EnvironmentsSection({ identity }: { identity: VerifiedDesktopIdentity }) {
  const authority = authorityFor(identity);
  const [environments, setEnvironments] = useState<EnvironmentListItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const load = useCallback(() => {
    void desktopClient.listEnvironments().then((result) => {
      if (result.ok) { setEnvironments(result.data.environments); setLoadError(null); }
      else setLoadError(plainError(result.error));
    });
  }, []);

  useEffect(() => { load(); }, [load]);
  // Changes made in the web cockpit (ending a freeze, editing approvals) show up when you come back.
  useEffect(() => { const onFocus = () => load(); window.addEventListener("focus", onFocus); return () => window.removeEventListener("focus", onFocus); }, [load]);

  async function createStandardSet() {
    setCreating(true);
    setCreateError(null);
    try {
      const existingSlugs = new Set((environments ?? []).map((e) => e.slug));
      for (const env of STANDARD_ENVIRONMENTS) {
        if (existingSlugs.has(env.slug)) continue;
        const result = await desktopClient.createEnvironment(env);
        if (!result.ok) { setCreateError(`${env.name}: ${plainError(result.error)}`); return; }
      }
      load();
    } finally {
      setCreating(false);
    }
  }

  // A tier the workspace already covers under its own slug (bl-prod as prod) is not missing.
  const missing = STANDARD_ENVIRONMENTS.filter((s) => !(environments ?? []).some((e) => e.slug === s.slug || e.tier === s.tier));

  return (
    <WorkspaceAuthority.Provider value={authorityFor(identity)}>
    <div>
      <RoleLimitsNotice identity={identity} />
      <SectionHeading title="Environments" detail="Choose where a verified commit runs. Development, testing, and production each map to their own cloud target; production additionally requires PR evidence, passing tests, and promotion of the exact commit." />
      <Notice title="A safe path by default" detail="Code moves through branch → pull request → verified development deploy → test → production. Selecting an environment never changes another environment's target." />
      {loadError && <p role="alert" className="mb-4 text-[12px] text-rose-300">{loadError}</p>}
      <DeployApprovalsInbox environments={environments ?? []} />
      <Group label="Workspace environments">
        {environments === null && loadError === null && <ActionRow title="Loading…" detail="Checking your workspace's configured environments." action={null} />}
        {environments !== null && environments.length === 0 && (
          <ActionRow
            title="No environments yet"
            detail="Create the standard development, staging and production set, or add one manually below."
            action={
              <button data-help-id="settings.workspace.environments-create-standard-empty" type="button" onClick={() => void createStandardSet()} disabled={creating || !authority.canAdminister} title={authority.canAdminister ? undefined : ADMIN_ONLY} className="rounded-md border border-white/10 bg-white/4 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/8 disabled:opacity-50">
                {creating ? "Creating…" : "Create development, staging, production"}
              </button>
            }
          />
        )}
        {environments !== null && environments.length > 0 && missing.length > 0 && (
          <ActionRow
            title="Missing standard environments"
            detail={`Not yet configured: ${missing.map((s) => s.slug).join(", ")}`}
            action={
              <button data-help-id="settings.workspace.environments-create-standard-missing" type="button" onClick={() => void createStandardSet()} disabled={creating || !authority.canAdminister} title={authority.canAdminister ? undefined : ADMIN_ONLY} className="rounded-md border border-white/10 bg-white/4 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/8 disabled:opacity-50">
                {creating ? "Creating…" : "Add missing"}
              </button>
            }
          />
        )}
        {createError && <div className="px-4 py-2 text-[12px] text-rose-300">{createError}</div>}
        {(environments ?? []).map((env) => (
          <div key={env.id} className="border-b border-white/4.5 last:border-b-0">
            <ActionRow
              title={`${env.name} (${env.tier})`}
              detail={`slug: ${env.slug}${env.archivedTenant ? ` · archived tenant ${env.archivedTenant}: no new deployments` : ""}${env.hasApprovalPolicy ? " · approval policy attached" : ""}${env.tags?.length ? ` · ${env.tags.join(" ")}` : ""}`}
              action={
                <button data-help-id="settings.workspace.environment-target-toggle" type="button" onClick={() => setExpandedId(expandedId === env.id ? null : env.id)} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/6">
                  {expandedId === env.id ? "Hide" : "Configure"}
                </button>
              }
            />
            {expandedId === env.id && <EnvironmentApprovalsEditor environment={env} onSaved={load} />}
            {expandedId === env.id && <EnvironmentTagsEditor environment={env} onSaved={load} />}
            {expandedId === env.id && <EnvironmentConfigurationPanel environmentId={env.id} />}
            {expandedId === env.id && <EnvironmentChangeWindowEditor environment={env} onSaved={load} />}
            {expandedId === env.id && <DeploymentTargetPanel environment={env} environments={environments ?? []} identity={identity} />}
          </div>
        ))}
      </Group>
      {(environments ?? []).some((e) => e.tags?.some((t) => /^(tenant|ring|region|batch):/.test(t))) && <FanOutPreview environments={environments ?? []} />}
      <NewEnvironmentForm onCreated={load} environmentCount={environments?.length ?? 0} />
    </div>
    </WorkspaceAuthority.Provider>
  );
}

/** Deploy approvals other people asked for that this owner or admin can decide, right here. */
export function DeployApprovalsInbox({ environments }: { environments: EnvironmentListItem[] }) {
  const [requests, setRequests] = useState<Array<{ id: string; environmentId: string; repositoryFullName: string; commitSha: string; requiredApprovals: number; approvals: number; expiresAt: string; kind?: string; reason?: string }>>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(() => { void desktopClient.listDeployApprovalsToDecide().then((r) => { if (r.ok) setRequests(r.data.requests); }, () => undefined); }, []);
  useEffect(() => { load(); }, [load]);
  if (requests.length === 0 && !message) return null;
  async function decide(id: string, decision: "approve" | "reject") {
    setBusy(id); setMessage(null);
    try {
      const r = await desktopClient.decideDeployApproval(id, decision, notes[id]?.trim() || undefined);
      const bypass = requests.find((q) => q.id === id)?.kind === "bypass";
      setMessage(r.ok ? (decision === "approve" ? (r.data.status === "approved" ? (bypass ? "Agreed. The requester can make this one emergency deployment within the hour." : "Approved. The requester can deploy now.") : `Approved (${r.data.approvals} of ${r.data.requiredApprovals}).`) : "Rejected.") : humanError(r.error, "The decision couldn't be saved."));
      load();
    } finally { setBusy(null); }
  }
  return (
    <Group label="Deploy approvals waiting for you">
      {requests.map((q) => (
        <ActionRow key={q.id}
          title={`${q.kind === "bypass" ? "Emergency bypass: " : ""}${q.repositoryFullName} @ ${q.commitSha.slice(0, 12)} → ${environments.find((e) => e.id === q.environmentId)?.name ?? "environment"}`}
          detail={`${q.kind === "bypass" ? "Skips policy, checks, rings, windows and change tickets. " : ""}${q.reason ? `"${q.reason}" · ` : ""}${q.approvals} of ${q.requiredApprovals} approval${q.requiredApprovals === 1 ? "" : "s"} · expires ${new Date(q.expiresAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`}
          action={<span className="flex gap-2">
            <input aria-label="Reason for your decision" value={notes[q.id] ?? ""} onChange={(e) => setNotes({ ...notes, [q.id]: e.target.value })} placeholder="Why" className="w-36 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[11px] text-zinc-100" />
            <button data-help-id="settings.workspace.deploy-approval-approve" type="button" disabled={busy !== null || (notes[q.id] ?? "").trim().length < 3} onClick={() => void decide(q.id, "approve")} className="rounded-md border border-emerald-500/30 px-2.5 py-1 text-[11px] text-emerald-200 hover:bg-emerald-500/10 disabled:opacity-50">{q.kind === "bypass" ? "Agree to bypass" : "Approve"}</button>
            <button data-help-id="settings.workspace.deploy-approval-reject" type="button" disabled={busy !== null} onClick={() => void decide(q.id, "reject")} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/6 disabled:opacity-50">Reject</button>
          </span>} />
      ))}
      {message && <p aria-live="polite" className="px-4 py-2 text-[12px] text-zinc-300">{message}</p>}
    </Group>);
}

/** How many owners or admins other than the deployer must approve releases to this environment. */
export function EnvironmentApprovalsEditor({ environment, onSaved }: { environment: EnvironmentListItem; onSaved: () => void }) {
  const authority = useContext(WorkspaceAuthority);
  const [current, setCurrent] = useState<{ level: number; approversShort: number } | null>(null);
  const [state, setState] = useState<{ kind: "idle" | "busy" | "saved" } | { kind: "error"; message: string }>({ kind: "idle" });
  useEffect(() => {
    let live = true;
    void desktopClient.getEnvironmentApprovals(environment.id).then((r) => { if (live) { if (r.ok) setCurrent(r.data); else setState({ kind: "error", message: humanError(r.error, "Approval rules couldn't be loaded.") }); } }, () => undefined);
    return () => { live = false; };
  }, [environment.id]);
  async function save(level: 0 | 1 | 2) {
    setState({ kind: "busy" });
    const r = await desktopClient.setEnvironmentApprovals(environment.id, level).catch(() => ({ ok: false as const, error: "approvals_unavailable" }));
    if (r.ok) { setCurrent(r.data); setState({ kind: "saved" }); onSaved(); return; }
    setState({ kind: "error", message: humanError(r.error, "The approval rule couldn't be saved.") });
  }
  return (
    <div className="mx-4 mb-3 rounded-lg border border-white/8 bg-white/[0.02] p-3 text-[12px]">
      <label className="block text-zinc-400">Approvals before a release deploys here
        <select data-help-id="settings.workspace.environment-approvals" value={current?.level ?? 0} disabled={current === null || state.kind === "busy" || !authority.canAdminister} title={authority.canAdminister ? undefined : ADMIN_ONLY} onChange={(e) => void save(Number(e.target.value) as 0 | 1 | 2)} className="mt-1 w-full rounded-md border border-white/10 bg-black/25 px-2 py-1.5 text-zinc-200">
          <option value={0}>None</option>
          <option value={1}>1 owner or admin other than the deployer</option>
          <option value={2}>2 owners or admins other than the deployer</option>
        </select>
      </label>
      {current && current.level === 0 && environment.tier === "prod" && <p className="mt-1 text-amber-300">Production releases deploy without anyone else approving them. Most teams require at least one approval here.</p>}
      {current && current.approversShort > 0 && <p className="mt-1 text-amber-300">This rule needs {current.approversShort} more owner{current.approversShort === 1 ? "" : "s"} or admin{current.approversShort === 1 ? "" : "s"} in the workspace before anyone can deploy here. Invite them from Settings → Permissions → Manage in cockpit.</p>}
      <p aria-live="polite" className={state.kind === "error" ? "mt-1 text-amber-300" : "mt-1 text-zinc-500"}>{state.kind === "saved" ? "Saved." : state.kind === "error" ? state.message : ""}</p>
    </div>);
}

/** Edit key:value tags (tenant:acme, region:eu, ring:1). Saved with a compare-and-set on the tags shown. */
export function EnvironmentTagsEditor({ environment, onSaved }: { environment: EnvironmentListItem; onSaved: () => void }) {
  const authority = useContext(WorkspaceAuthority);
  const [text, setText] = useState((environment.tags ?? []).join(" "));
  const [state, setState] = useState<{ kind: "idle" | "busy" | "saved" } | { kind: "error"; message: string }>({ kind: "idle" });
  const proposed = text.split(/[\s,]+/).filter(Boolean);
  const normalized = normalizeTags(proposed);
  async function save() {
    if (!normalized.ok) return;
    setState({ kind: "busy" });
    const r = await desktopClient.setEnvironmentTags(environment.id, normalized.tags, environment.tags ?? []).catch(() => ({ ok: false as const, error: "unavailable" }));
    if (r.ok) { setState({ kind: "saved" }); onSaved(); return; }
    setState({ kind: "error", message: r.error === "tags_changed" ? "Someone changed these tags. Reload the list and try again." : r.error === "desktop_session_required" ? "Only owners and admins can change environment tags." : "Tags could not be saved. Try again." });
  }
  return (
    <div className="mx-4 mb-3 rounded-lg border border-white/8 bg-white/[0.02] p-3 text-[12px]">
      <label className="block text-zinc-400">Tags (key:value, space separated)
        <input data-help-id="settings.workspace.environment-tags" value={text} onChange={(e) => { setText(e.target.value); setState({ kind: "idle" }); }} placeholder="tenant:acme region:eu ring:1" spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
      </label>
      {!normalized.ok && <p className="mt-1 text-amber-300">{normalized.reasons.join(" ")} Not valid: {normalized.invalid.join(", ")}. Example: tenant:acme ring:1</p>}
      <div className="mt-2 flex items-center gap-3">
        <button data-help-id="settings.workspace.environment-tags-save" type="button" disabled={!normalized.ok || state.kind === "busy" || !authority.canAdminister} title={authority.canAdminister ? undefined : ADMIN_ONLY} onClick={() => void save()} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6 disabled:opacity-50">{state.kind === "busy" ? "Saving…" : "Save tags"}</button>
        <span aria-live="polite" className={state.kind === "error" ? "text-amber-300" : "text-zinc-400"}>{state.kind === "saved" ? "Saved." : state.kind === "error" ? state.message : ""}</span>
      </div>
    </div>);
}

/** Roll back to the last good version: fills the form with it; dispatch still goes through every gate. */
export function RollbackCard({ target, resolvedCommit, active, onPrepare }: { target: RollbackTarget; resolvedCommit: string | null; active: boolean; onPrepare: (ref: string, kind: "branch" | "tag") => void }) {
  const [exact, setExact] = useState<{ kind: "idle" | "confirm" | "running" } | { kind: "done" | "error"; message: string }>({ kind: "idle" });
  const [exactKey] = useState(() => crypto.randomUUID());
  async function rollBackExactly(executionId: string) {
    setExact({ kind: "running" });
    const result = await desktopClient.rollbackDeployment({ executionId, idempotencyKey: exactKey }).catch(() => ({ ok: false as const, error: "unavailable" }));
    setExact(result.ok ? { kind: "done", message: "Rollback started with the same commit and artifact as that deployment. Follow it under Deployments." } : { kind: "error", message: humanError(result.error, "The rollback couldn't start. Try again, or use Deployments → Roll back to this.") });
  }
  if (target.kind === "none") return target.reason === "no_earlier_success" ? <p className="mt-3 text-[11px] text-zinc-500">No older successful version of this repository is recorded here (only the one deployed now), so there is nothing to roll back to.</p> : null;
  const matches = active ? rollbackCommitMatches(target, resolvedCommit) : null;
  const when = new Date(target.to.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-[12px]">
      <p className="text-zinc-300">Version to roll back to: <span className="font-mono">{target.to.sourceCommitSha!.slice(0, 12)}</span> from {target.to.sourceKind} <span className="font-mono">{target.to.sourceRef}</span>, deployed {when}. It is the last good version before the one deployed now{target.from.sourceCommitSha ? <> (<span className="font-mono">{target.from.sourceCommitSha.slice(0, 7)}</span>)</> : null}.</p>
      <p className="mt-1 text-zinc-500">{target.note} Rolling back is an ordinary deployment: policy, checks, rings, change window and approvals still apply.{target.to.sourceKind === "branch" ? " Prepare rollback fills the form with the branch as it is now; Roll back to this exact commit redeploys the recorded commit and artifact, like Deployments → Roll back to this." : ""}</p>
      <button data-help-id="settings.workspace.deploy-rollback" type="button" onClick={() => onPrepare(target.to.sourceRef!, target.to.sourceKind === "tag" ? "tag" : "branch")} className="mt-2 rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6">Prepare rollback to this version</button>
      {target.to.sourceKind === "branch" && (exact.kind === "confirm"
        ? <span className="ml-2 inline-flex gap-1.5"><button type="button" onClick={() => void rollBackExactly(target.to.id)} className="mt-2 rounded-md border border-white/15 px-2.5 py-1 text-[11px] text-white">Redeploy {target.to.sourceCommitSha!.slice(0, 7)}</button><button type="button" onClick={() => setExact({ kind: "idle" })} className="mt-2 px-2 py-1 text-[11px] text-zinc-400">Cancel</button></span>
        : <button type="button" disabled={exact.kind === "running"} onClick={() => setExact({ kind: "confirm" })} className="ml-2 mt-2 rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6 disabled:opacity-50">{exact.kind === "running" ? "Rolling back…" : "Roll back to this exact commit"}</button>)}
      {(exact.kind === "done" || exact.kind === "error") && <p role="status" className={`mt-2 ${exact.kind === "error" ? "text-amber-300" : "text-zinc-300"}`}>{exact.message}</p>}
      {active && <p aria-live="polite" className={`mt-2 ${matches === false ? "text-amber-300" : "text-zinc-400"}`}>{matches === null ? "Rollback prepared. Check readiness to confirm the commit before dispatching." : matches ? "Readiness resolved the same commit, so dispatching redeploys the last good version." : `Readiness resolved ${resolvedCommit!.slice(0, 12)}, not the last good commit: the branch has moved. Use a tag for that commit instead.`}</p>}
    </div>);
}

/** Human summary of whether deployments are allowed right now. */
function windowStatusText(stored: unknown, now: Date): string {
  const parsed = parseChangeWindowRule(stored);
  if (parsed.kind === "unreadable") return "The saved rule cannot be read, so deployments here are refused until it is fixed.";
  const d = evaluateChangeWindow(parsed, now);
  const zone = parsed.kind === "rule" ? parsed.rule.timeZone : undefined;
  const when = (iso: string | null) => formatInRuleZone(iso, zone);
  if (d.open) return d.reason === "no_rule" ? "No window set: deployments are allowed at any time." : `Open now${d.closesAt ? ` until ${when(d.closesAt)}` : ""}.`;
  if (d.reason === "freeze") return `Frozen: ${d.freezeReason}, until ${when(d.freezeEndsAt)}.${d.nextOpen ? ` Next opening ${when(d.nextOpen.startUtc)}.` : ""}`;
  return `Closed now.${d.nextOpen ? ` Next opening ${when(d.nextOpen.startUtc)}.` : " No opening in the next 31 days."}`;
}

/** Change windows and freezes for one environment. Deployments outside them are refused, except an audited production emergency bypass. */
export function EnvironmentChangeWindowEditor({ environment, onSaved, now: fixedNow }: { environment: EnvironmentListItem; onSaved: () => void; now?: Date }) {
  const authority = useContext(WorkspaceAuthority);
  // Re-evaluate every minute so "Frozen" or "Closed" clears when the freeze or window ends.
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => { if (fixedNow) return; const t = setInterval(() => setTick(Date.now()), 60_000); return () => clearInterval(t); }, [fixedNow]);
  const now = fixedNow ?? new Date(tick);
  const [form, setForm] = useState(() => ruleToForm(environment.changeWindowRule ?? null));
  const [state, setState] = useState<{ kind: "idle" | "busy" | "saved" } | { kind: "error"; message: string }>({ kind: "idle" });
  const candidate = formToRule(form);
  const update = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }); setState({ kind: "idle" }); };
  const toggleDay = (day: Weekday) => update({ weekdays: form.weekdays.includes(day) ? form.weekdays.filter((d) => d !== day) : WEEKDAYS.filter((d) => d === day || form.weekdays.includes(d)) });
  async function save() {
    if (!candidate.ok) return;
    setState({ kind: "busy" });
    const r = await desktopClient.setEnvironmentChangeWindow(environment.id, candidate.rule, environment.changeWindowRule ?? null).catch(() => ({ ok: false as const, error: "unavailable" }));
    if (r.ok) { setState({ kind: "saved" }); onSaved(); return; }
    setState({ kind: "error", message: r.error === "change_window_changed" ? "Someone changed this window. Reload the list and try again." : r.error === "desktop_session_required" ? "Only owners and admins can change change windows." : r.error === "active_freeze_removal_refused" ? "A freeze that is in force can't be removed by editing the window. Use End freeze early below, which records who ended it and why. Nothing was changed." : humanError(r.error, "The change window could not be saved. Try again.") });
  }
  const storedRule = parseChangeWindowRule(environment.changeWindowRule ?? null);
  const liftedFreezes = storedRule.kind === "rule" ? storedRule.rule.liftedFreezes ?? [] : [];
  const endedEarly = (f: { startUtc: string; reason: string }) => liftedFreezes.some((l) => Date.parse(l.occurrenceStartUtc) === Date.parse(f.startUtc) && l.reason === f.reason && Date.parse(l.endedAtUtc) <= now.getTime());
  const activeFreezeReasons = storedRule.kind === "rule" ? [...new Set(storedRule.rule.freezes.filter((f) => Date.parse(f.startUtc) <= now.getTime() && Date.parse(f.endUtc) > now.getTime() && !endedEarly(f)).map((f) => f.reason))] : [];
  const zone = storedRule.kind === "rule" ? storedRule.rule.timeZone : undefined;
  const [endWhy, setEndWhy] = useState("");
  const [endState, setEndState] = useState<{ kind: "idle" | "busy" } | { kind: "done" | "error"; message: string }>({ kind: "idle" });
  async function endFreeze(freezeReason: string) {
    setEndState({ kind: "busy" });
    const r = await desktopClient.endDeploymentFreeze(freezeReason, endWhy.trim()).catch(() => ({ ok: false as const, error: "unavailable" }));
    if (r.ok) { setEndState({ kind: "done", message: `Freeze "${freezeReason}" ended for ${r.data.environments.join(", ")}.${r.data.auditRecorded ? " Your reason is in the audit log." : " The audit record couldn't be written; note this in your incident record."}` }); setEndWhy(""); setTick(Date.now() + 2_000); onSaved(); return; }
    setEndState({ kind: "error", message: r.error === "owner_required_to_end_long_freeze" ? "This freeze lasts more than a day, so only a workspace owner can end it early." : r.error === "no_matching_freeze" ? "That freeze has already ended or changed. Reload the list." : r.error === "desktop_session_required" ? "Only owners and admins can end a freeze." : humanError(r.error, "The freeze couldn't be ended. Try again.") });
  }
  return (
    <div className="mx-4 mb-3 rounded-lg border border-white/8 bg-white/[0.02] p-3 text-[12px]">
      <p className="text-zinc-300">Change window</p>
      <p className="mt-1 text-zinc-400" aria-live="polite">{windowStatusText(environment.changeWindowRule ?? null, now)}</p>
      {activeFreezeReasons.length > 0 && (
        <div className="mt-2 rounded-md border border-amber-500/20 bg-amber-500/5 p-2">
          <label className="block text-zinc-300">Why end this freeze early? (at least 10 characters, recorded in the audit log)
            <input data-help-id="settings.workspace.freeze-end-reason" value={endWhy} onChange={(e) => { setEndWhy(e.target.value); setEndState({ kind: "idle" }); }} maxLength={500} className="mt-1 w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200" />
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            {activeFreezeReasons.map((reason) => <button key={reason} data-help-id="settings.workspace.freeze-end" type="button" disabled={endState.kind === "busy" || endWhy.trim().length < 10} onClick={() => void endFreeze(reason)} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6 disabled:opacity-50">{activeFreezeReasons.length > 1 ? `End freeze "${reason}" early` : "End freeze early"}</button>)}
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">Ends this freeze on every environment it covers. A freeze longer than a day needs an owner.</p>
          {(endState.kind === "done" || endState.kind === "error") && <p aria-live="polite" className={`mt-1 ${endState.kind === "error" ? "text-amber-300" : "text-zinc-300"}`}>{endState.message}</p>}
        </div>
      )}
      <fieldset className="mt-2"><legend className="text-zinc-400">Days the window starts on ({form.timeZone || "UTC"})</legend>
        <div className="mt-1 flex flex-wrap gap-2">{WEEKDAYS.map((day) => <label key={day} className="inline-flex items-center gap-1 text-zinc-300"><input type="checkbox" checked={form.weekdays.includes(day)} onChange={() => toggleDay(day)} />{day}</label>)}</div>
      </fieldset>
      <label className="mt-2 block text-zinc-400">Time zone (for example America/New_York; daylight saving is handled)
        <input data-help-id="settings.workspace.change-window-time-zone" value={form.timeZone ?? "UTC"} onChange={(e) => update({ timeZone: e.target.value })} placeholder="UTC" spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
      </label>
      <label className="mt-2 block text-zinc-400">Windows (HH:MM-HH:MM in that time zone, comma separated; leave empty for any time)
        <input data-help-id="settings.workspace.change-window-times" value={form.windowsText} onChange={(e) => update({ windowsText: e.target.value })} placeholder="22:00-02:00" spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
      </label>
      <label className="mt-2 block text-zinc-400">Freezes (one per line: start to end: reason)
        <textarea data-help-id="settings.workspace.change-window-freezes" value={form.freezesText} onChange={(e) => update({ freezesText: e.target.value })} rows={2} placeholder="2026-12-20 to 2027-01-02: Holiday freeze" spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
      </label>
      {liftedFreezes.length > 0 && <ul className="mt-1 space-y-0.5 text-[11px] text-zinc-400">{liftedFreezes.map((l) => <li key={`${l.occurrenceStartUtc}|${l.reason}`}>Ended early: "{l.reason}" (from {formatInRuleZone(l.occurrenceStartUtc, zone)}) ended at {formatInRuleZone(l.endedAtUtc, zone)}.</li>)}</ul>}
      <label className="mt-2 block text-zinc-400">Weekly freezes (one per line: days start-end: reason, in that time zone)
        <textarea data-help-id="settings.workspace.change-window-weekly-freezes" value={form.recurringText ?? ""} onChange={(e) => update({ recurringText: e.target.value })} rows={2} placeholder="Fri 16:00-23:59: No Friday deploys" spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
      </label>
      {!candidate.ok && <p className="mt-1 text-amber-300">{plainError(candidate.error)}</p>}
      <div className="mt-2 flex items-center gap-3">
        <button data-help-id="settings.workspace.change-window-save" type="button" disabled={!candidate.ok || state.kind === "busy" || !authority.canAdminister} title={authority.canAdminister ? undefined : ADMIN_ONLY} onClick={() => void save()} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6 disabled:opacity-50">{state.kind === "busy" ? "Saving…" : "Save change window"}</button>
        <span aria-live="polite" className={state.kind === "error" ? "text-amber-300" : "text-zinc-400"}>{state.kind === "saved" ? "Saved." : state.kind === "error" ? state.message : ""}</span>
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">Deployments to this environment are refused outside the window and during a freeze. A production emergency bypass, which is audited, still works.</p>
    </div>);
}

/** Preview which environments a tag selector would reach, in ring order. Planning only; nothing is deployed. */
/** Why a ring environment is waiting, when the service gave a reason code but no detail. */
const WAITING_FOR: Record<string, string> = {
  no_previous_ring_environment: "Waiting: the ring before this one has no environments.",
  previous_ring_not_deployed: "Waiting for the previous ring to run this commit.",
  previous_ring_failed: "Stopped: an environment in the previous ring failed this commit.",
  previous_ring_rolled_back: "Stopped: an environment in the previous ring was rolled back from this commit.",
  ring_batch_full: "Waiting for a free slot in this ring's batch.",
  outside_change_window: "Waiting for this environment's change window to open.",
  deployment_freeze_active: "Waiting: this environment is in a deployment freeze.",
};

export function FanOutPreview({ environments }: { environments: EnvironmentListItem[] }) {
  const [selector, setSelector] = useState("tenant:*");
  const [repository, setRepository] = useState("");
  const [ref, setRef] = useState("");
  const [refKind, setRefKind] = useState<"tag" | "branch">("tag");
  const [rollout, setRollout] = useState<FanOutStatusDto | null>(null);
  const [rolloutError, setRolloutError] = useState<string | null>(null);
  const [deploying, setDeploying] = useState(false);
  const [ringResults, setRingResults] = useState<Array<{ name: string; ok: boolean; message: string }>>([]);
  // Archived tenants take no new deployments, so they never appear in a rollout plan.
  const plan = planFanOut(environments.filter((e) => !e.archivedTenant).map((e) => ({ id: e.id, name: e.name, tier: e.tier, tags: e.tags ?? [] })), selector);
  const canCheck = plan.ok && /^[\w.-]+\/[\w.-]+$/.test(repository.trim()) && ref.trim().length > 0;

  async function check() {
    setRolloutError(null);
    const r = await desktopClient.fanOutStatus({ selector, repositoryFullName: repository.trim(), ref: ref.trim(), refKind });
    if (r.ok) setRollout(r.data); else { setRollout(null); setRolloutError(humanError(r.error, "The rollout couldn't be read. Check the repository and version.")); }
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
  /** Deploy every ready environment in the next ring. Each one is its own deployment with all of its gates. */
  async function deployNextRing() {
    if (!rollout || rollout.nextRing === "none") return;
    const ring = rollout.rings.find((r) => r.ring === rollout.nextRing);
    if (!ring) return;
    setDeploying(true); setRingResults([]);
    const results: Array<{ name: string; ok: boolean; message: string }> = [];
    for (const env of ring.environments.filter((e) => e.state === "ready")) {
      const r = await desktopClient.triggerAwsDeploy({ repositoryFullName: repository.trim(), environmentId: env.id, sourceRef: ref.trim(), sourceKind: refKind, idempotencyKey: `fanout-${rollout.commit.slice(0, 12)}-${env.id}` });
      results.push({ name: env.name, ok: r.ok, message: r.ok ? "Started." : humanError(r.error, "Refused.") });
      setRingResults([...results]);
    }
    setDeploying(false);
    await check();
  }

  const STATE: Record<string, string> = { deployed: "deployed", rolled_back: "rolled back", failed: "failed", running: "running", ready: "ready", waiting: "waiting" };
  return (
    <Group label="Tenant fan-out">
      <div className="px-4 py-3 text-[12px]">
        <label className="block text-zinc-400">Tag selector (all terms must match; key:* matches any value)
          <input data-help-id="settings.workspace.fanout-selector" value={selector} onChange={(e) => setSelector(e.target.value)} spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
        </label>
        <div aria-live="polite" className="mt-3">
          {!plan.ok ? <p className="text-amber-300">Use key:value terms, for example tenant:* region:eu.</p>
            : plan.plan.matched === 0 ? <p className="text-zinc-400">No environments match.</p>
            : !rollout ? <ol className="space-y-1.5">{plan.plan.rings.map((r) => <li key={String(r.ring)}><span className="text-zinc-400">{r.ring === null ? "No ring (last)" : `Ring ${r.ring}`}:</span> <span className="text-zinc-200">{r.environments.map((e) => e.name).join(", ")}</span></li>)}</ol>
            : <ol className="space-y-2">{rollout.rings.map((r) => (
                <li key={String(r.ring)}>
                  <span className="text-zinc-400">{r.ring === null ? "No ring" : `Ring ${r.ring}`} · {r.state.replace("_", " ")}:</span>{" "}
                  <span className="text-zinc-200">{r.environments.map((e) => { const refused = e.state === "ready" && ringResults.some((x) => !x.ok && x.name === e.name); return `${e.name} (${refused ? "refused, see below" : STATE[e.state]})`; }).join(", ")}</span>
                  {r.environments.filter((e) => e.state === "waiting" && (e.detail || e.waitingFor)).slice(0, 1).map((e) => <span key={e.id} className="block text-[11px] text-zinc-500">{e.detail ?? WAITING_FOR[e.waitingFor ?? ""] ?? "Waiting for an earlier gate."}</span>)}
                </li>))}</ol>}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <input aria-label="Repository for the rollout" value={repository} onChange={(e) => setRepository(e.target.value)} placeholder="owner/repository" spellCheck={false} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
          <input aria-label="Tag or branch to roll out" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="v1.4.0" spellCheck={false} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
          <select aria-label="Tag or branch" value={refKind} onChange={(e) => setRefKind(e.target.value as "tag" | "branch")} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-[12px] text-zinc-200"><option value="tag">Tag (recommended)</option><option value="branch">Branch</option></select>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" disabled={!canCheck} onClick={() => void check()} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6 disabled:opacity-50">Check rollout</button>
          {rollout && rollout.nextRing !== "none" && <button type="button" disabled={deploying} onClick={() => void deployNextRing()} className="rounded-md bg-zinc-100 px-2.5 py-1 text-[11px] font-medium text-zinc-950 disabled:opacity-50">{deploying ? "Deploying…" : `${ringResults.some((x) => !x.ok) ? "Try again: " : ""}Deploy ${rollout.nextRing === null ? "untagged environments" : `ring ${rollout.nextRing}`}`}</button>}
          {rollout?.complete && <span className="text-[11px] text-zinc-300">Every environment has {rollout.commit.slice(0, 12)}.</span>}
        </div>
        {rolloutError && <p className="mt-2 text-amber-300">{rolloutError}</p>}
        {ringResults.length > 0 && <ul className="mt-2 space-y-0.5">{ringResults.map((r) => <li key={r.name} className={r.ok ? "text-zinc-300" : "text-amber-300"}>{r.name}: {r.message}</li>)}</ul>}
        <p className="mt-3 text-[11px] text-zinc-500">Each environment deploys on its own, with its own policy, checks, change tickets and approvals. A ring above 0 waits for the previous ring (add rollout:all to wait for all of it), the rollout halts if the previous ring failed the commit, and batch:K limits how many environments in a ring deploy at once. Use a tag so every ring gets the same commit.</p>
      </div>
    </Group>);
}

function NewEnvironmentForm({ onCreated, environmentCount = 0 }: { onCreated: () => void; environmentCount?: number }) {
  const authority = useContext(WorkspaceAuthority);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [tier, setTier] = useState("dev");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  // An old failure no longer applies once environments change elsewhere (for example the one-click setup).
  useEffect(() => { setError(null); }, [environmentCount]);

  const slugProblem = slug && !ENVIRONMENT_SLUG.test(slug.trim().toLowerCase()) ? SLUG_RULE : null;
  async function submit() {
    setBusy(true); setError(null); setOk(false);
    try {
      const result = await desktopClient.createEnvironment({ slug, name, tier });
      if (!result.ok) { setError(plainError(result.error)); return; }
      // The service answers an existing slug with the existing environment instead of an error.
      if (!result.data.created) { setError(`An environment with the slug ${result.data.slug} already exists (${result.data.name}). Nothing was changed; choose another slug.`); return; }
      setOk(true);
      setSlug(""); setName("");
      onCreated();
      setTimeout(() => setOk(false), 1500);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group label="New environment">
      <div className="px-4 py-3.5 space-y-3">
        <div className="grid grid-cols-3 gap-3">
          <LabeledInput label="Slug" placeholder="staging" value={slug} onChange={(v) => { setSlug(v); setError(null); }} />
          <LabeledInput label="Display name" placeholder="Staging" value={name} onChange={(v) => { setName(v); setError(null); }} />
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Tier</span>
            <select data-help-id="settings.workspace.environment-tier" value={tier} onChange={(event) => setTier(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              {["dev", "test", "qa", "uat", "stage", "preprod", "prod"].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
        </div>
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.environment-create" type="button" onClick={() => void submit()} disabled={!authority.canAdminister || busy || !slug || !name || Boolean(slugProblem)} className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50">
            {busy ? "Creating…" : "Create environment"}
          </button>
          {ok && <span className="text-[12px] text-emerald-300">Created</span>}
        </div>
        {slugProblem && !error && <p className="text-[12px] text-amber-300">{slugProblem}</p>}
        {error && <p role="alert" className="text-[12px] text-rose-300">{error}</p>}
      </div>
    </Group>
  );
}

const ENVIRONMENT_SLUG = /^[a-z0-9][a-z0-9-]{0,31}$/;
const SLUG_RULE = "Slugs use lowercase letters, digits and hyphens, start with a letter or digit, and have at most 32 characters (for example prod-eu).";

/**
 * Per-service targets: when a repository has one here, deploying it rolls out the exact image digest
 * CI reported for the commit (build once, deploy the same bytes everywhere) instead of restarting
 * the environment's default service.
 */
export function ServiceTargetsEditor({ environmentId, repositories, onChanged }: { environmentId: string; repositories: string[]; onChanged: () => void }) {
  const [targets, setTargets] = useState<ServiceDeploymentTarget[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ repositoryFullName: "", roleArn: "", region: "", ecsCluster: "", ecsService: "", containerName: "", imageRepository: "" });
  const load = useCallback(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.listServiceTargets(environmentId)).then((r) => { if (live) { if (r.ok) setTargets(r.data.targets); else setError(humanError(r.error, "Service targets couldn't be loaded.")); } }, () => { if (live) setError("Service targets couldn't be loaded."); });
    return () => { live = false; };
  }, [environmentId]);
  useEffect(() => load(), [load]);
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: event.target.value }));
  async function save() {
    setBusy(true); setError(null);
    try {
      const r = await desktopClient.saveServiceTarget({ environmentId, ...form });
      if (!r.ok) { setError(humanError(r.error, "The service target couldn't be saved.")); return; }
      setForm({ repositoryFullName: "", roleArn: "", region: "", ecsCluster: "", ecsService: "", containerName: "", imageRepository: "" });
      onChanged(); load();
    } finally { setBusy(false); }
  }
  async function remove(repositoryFullName: string) {
    setBusy(true); setError(null);
    try {
      const r = await desktopClient.removeServiceTarget(environmentId, repositoryFullName);
      if (!r.ok) { setError(humanError(r.error, "The service target couldn't be removed.")); return; }
      onChanged(); load();
    } finally { setBusy(false); }
  }
  const input = "w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25";
  const fields: Array<[keyof typeof form, string, string]> = [["roleArn", "Role ARN", "arn:aws:iam::123456789012:role/v19-deploy"], ["region", "Region", "us-east-1"], ["ecsCluster", "Cluster", "prod"], ["ecsService", "Service", "checkout"], ["containerName", "Container", "app"], ["imageRepository", "Image repository", "123456789012.dkr.ecr.us-east-1.amazonaws.com/checkout"]];
  return (
    <section aria-labelledby={`service-targets-${environmentId}`} className="mt-2 space-y-2 border-t border-white/4 pt-3">
      <h4 id={`service-targets-${environmentId}`} className="text-[12px] font-medium text-zinc-200">Service targets (image deploys)</h4>
      <p className="text-[11px] text-zinc-500">Give a repository its own ECS service here and V19 deploys the exact image digest your CI reported for the commit, using .github/workflows/v19-deploy-aws-ecs-image.yml (it must match V19&apos;s template exactly). Promotion then requires the same digest to have succeeded in the earlier environment. Repositories without a service target keep using the restart target above.</p>
      {targets && targets.length > 0 && (
        <ul className="divide-y divide-white/5 rounded-lg border border-white/8">
          {targets.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px] text-zinc-300">
              <span className="min-w-0 break-all"><span className="text-zinc-100">{t.repositoryFullName}</span> → {t.ecsCluster}/{t.ecsService} · container {t.containerName} · {t.imageRepository} ({t.region})</span>
              <button type="button" disabled={busy} onClick={() => void remove(t.repositoryFullName)} className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/6 disabled:opacity-50">Remove</button>
            </li>
          ))}
        </ul>
      )}
      {targets && targets.length === 0 && <p className="text-[12px] text-zinc-500">No service targets. Every repository restarts the default target.</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block text-[11px] text-zinc-500">Repository</span>
          <input list={`service-target-repos-${environmentId}`} value={form.repositoryFullName} onChange={set("repositoryFullName")} placeholder="owner/repo" className={input} />
          <datalist id={`service-target-repos-${environmentId}`}>{repositories.map((r) => <option key={r} value={r} />)}</datalist>
        </label>
        {fields.map(([key, label, placeholder]) => (
          <label key={key} className="block"><span className="mb-1 block text-[11px] text-zinc-500">{label}</span><input value={form[key]} onChange={set(key)} placeholder={placeholder} className={input} /></label>
        ))}
      </div>
      <button type="button" disabled={busy || Object.values(form).some((v) => !v.trim())} onClick={() => void save()} className="rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50">{busy ? "Saving…" : "Save service target"}</button>
      {error && <p role="alert" className="text-[12px] text-rose-300">{error}</p>}
    </section>
  );
}

/**
 * Workflow targets: deploy a repository by running its own GitHub Actions workflow (any cloud or
 * platform). V19 applies every gate first, then dispatches the workflow with environment, commit,
 * digest and v19_execution inputs.
 */
export function WorkflowTargetsEditor({ environmentId, repositories, onChanged, otherEnvironments = [], onRepositoryRegistered }: { environmentId: string; repositories: string[]; onChanged: () => void; otherEnvironments?: Array<{ id: string; name: string }>; onRepositoryRegistered?: (repository: { id: string; displayName: string; provider: string }) => void }) {
  // Opt-in per environment: a workspace can hold many teams' environments, so nothing is preselected.
  const [alsoApplyTo, setAlsoApplyTo] = useState<ReadonlySet<string>>(() => new Set());
  const [targets, setTargets] = useState<Array<{ id: string; repositoryFullName: string; workflowFile: string }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [repositoryFullName, setRepositoryFullName] = useState("");
  const [workflowFile, setWorkflowFile] = useState("");
  const load = useCallback(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.listWorkflowTargets(environmentId)).then((r) => { if (live) { if (r.ok) setTargets(r.data.targets); else setError(humanError(r.error, "Workflow targets couldn't be loaded.")); } }, () => { if (live) setError("Workflow targets couldn't be loaded."); });
    return () => { live = false; };
  }, [environmentId]);
  useEffect(() => load(), [load]);
  async function save() {
    setBusy(true); setError(null);
    try {
      const r = await desktopClient.saveWorkflowTarget({ environmentId, repositoryFullName, workflowFile });
      if (!r.ok) { setError(humanError(r.error, "The workflow target couldn't be saved.")); return; }
      // A workflow target is only deployable from the form once its repository is registered here.
      const fullName = repositoryFullName.trim().toLowerCase();
      if (!repositories.some((r) => r.toLowerCase() === fullName)) {
        const [remoteOwner, remoteName] = fullName.split("/");
        const reg = await desktopClient.registerRepository({ provider: "github", remoteOwner, remoteName });
        if (reg.ok) onRepositoryRegistered?.({ id: reg.data.id, displayName: reg.data.displayName, provider: "github" });
        else setError(`Saved, but ${fullName} couldn't be registered for deployments: ${humanError(reg.error, "register it under Repositories.")}`);
      }
      for (const other of otherEnvironments.filter((o) => alsoApplyTo.has(o.id))) {
        const o = await desktopClient.saveWorkflowTarget({ environmentId: other.id, repositoryFullName, workflowFile });
        if (!o.ok) { setError(`Saved here, but not in ${other.name}: ${humanError(o.error, "the workflow target couldn't be saved.")}`); onChanged(); load(); return; }
      }
      setRepositoryFullName(""); setWorkflowFile(""); setAlsoApplyTo(new Set()); onChanged(); load();
    } finally { setBusy(false); }
  }
  async function remove(repo: string) {
    setBusy(true); setError(null);
    try {
      const r = await desktopClient.removeWorkflowTarget(environmentId, repo);
      if (!r.ok) { setError(humanError(r.error, "The workflow target couldn't be removed.")); return; }
      onChanged(); load();
    } finally { setBusy(false); }
  }
  const input = "w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25";
  return (
    <section aria-labelledby={`workflow-targets-${environmentId}`} className="mt-2 space-y-2 border-t border-white/4 pt-3">
      <h4 id={`workflow-targets-${environmentId}`} className="text-[12px] font-medium text-zinc-200">Workflow targets (your own pipeline)</h4>
      <p className="text-[11px] text-zinc-500">Deploy a repository with its own GitHub Actions workflow, for any cloud or platform. V19 runs every gate first, then starts the workflow with the inputs <span className="font-mono">environment</span>, <span className="font-mono">commit</span>, <span className="font-mono">digest</span> and <span className="font-mono">v19_execution</span>; the workflow must declare all four. A run that builds a different commit is never counted as a success.</p>
      {targets && targets.length > 0 && (
        <ul className="divide-y divide-white/5 rounded-lg border border-white/8">
          {targets.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px] text-zinc-300">
              <span className="min-w-0 break-all"><span className="text-zinc-100">{t.repositoryFullName}</span> → .github/workflows/{t.workflowFile}</span>
              <button type="button" disabled={busy} onClick={() => void remove(t.repositoryFullName)} className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/6 disabled:opacity-50">Remove</button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block text-[11px] text-zinc-500">Repository</span>
          <input list={`workflow-target-repos-${environmentId}`} value={repositoryFullName} onChange={(e) => setRepositoryFullName(e.target.value)} placeholder="owner/repo" className={input} />
          <datalist id={`workflow-target-repos-${environmentId}`}>{repositories.map((r) => <option key={r} value={r} />)}</datalist>
        </label>
        <label className="block"><span className="mb-1 block text-[11px] text-zinc-500">Workflow file</span><input value={workflowFile} onChange={(e) => setWorkflowFile(e.target.value)} placeholder="deploy.yml" className={input} /></label>
      </div>
      <RolloutStrategyHelper onUseWorkflow={(filename) => setWorkflowFile(filename)} />
      {otherEnvironments.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-[11px] text-zinc-500">Also use this workflow in</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {otherEnvironments.map((o) => (
              <label key={o.id} className="flex items-center gap-2 text-[11px] text-zinc-400">
                <input type="checkbox" checked={alsoApplyTo.has(o.id)} onChange={(e) => setAlsoApplyTo((current) => { const next = new Set(current); if (e.target.checked) next.add(o.id); else next.delete(o.id); return next; })} />
                {o.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <button type="button" disabled={busy || !repositoryFullName.trim() || !workflowFile.trim()} onClick={() => void save()} className="rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50">{busy ? "Saving…" : "Save workflow target"}</button>
      {error && <p role="alert" className="text-[12px] text-rose-300">{error}</p>}
    </section>
  );
}

const deployFormMemory = new Map<string, { repo: string; sourceRef: string; sourceKind: "branch" | "tag"; promotedFrom: string }>();
/**
 * Deployments → Deploy: the everyday way to ship. Pick an environment and run the same
 * policy-checked deploy that Settings → Environments offers, without the target setup around it.
 */
export function DeployPanel({ identity, onOpenEnvironments }: { identity: VerifiedDesktopIdentity; onOpenEnvironments?: () => void }) {
  const [environments, setEnvironments] = useState<EnvironmentListItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [environmentId, setEnvironmentId] = useState("");
  useEffect(() => {
    let live = true;
    void desktopClient.listEnvironments().then((result) => {
      if (!live) return;
      if (!result.ok) { setLoadError(plainError(result.error)); return; }
      const usable = (result.data.environments as EnvironmentListItem[]).filter((e) => !e.archivedTenant);
      setEnvironments(usable);
      // Start with the lowest-risk environment, so the first click never lands on production.
      const first = usable.find((e) => e.tier !== "prod") ?? usable[0];
      setEnvironmentId((current) => current || first?.id || "");
    }, () => { if (live) setLoadError("Environments could not be loaded. Try again."); });
    return () => { live = false; };
  }, []);
  const environment = environments?.find((e) => e.id === environmentId);
  const setupLink = onOpenEnvironments ? <button data-help-id="releases.workspace.deploy-open-environments" type="button" onClick={onOpenEnvironments} className="underline underline-offset-2 hover:text-white">Settings → Environments</button> : <span>Settings → Environments</span>;
  return (
    <WorkspaceAuthority.Provider value={authorityFor(identity)}>
      <section aria-labelledby="deploy-panel-heading" className="glass-card p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="deploy-panel-heading" className="text-sm font-semibold text-white">Deploy</h2>
            <p className="mt-1 text-[12px] text-zinc-400">Pick an environment and a branch or tag. V19 checks every gate first: approvals, change windows, tests and promotion from a lower environment. A production approval has to come from an owner or admin other than the person deploying.</p>
          </div>
          {environments && environments.length > 0 && <label className="block min-w-48">
            <span className="mb-1 block text-[11px] text-zinc-500">Environment</span>
            <select data-help-id="releases.workspace.deploy-environment" value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              {environments.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.tier})</option>)}
            </select>
          </label>}
        </div>
        {loadError && <p role="alert" className="mt-3 text-[12px] text-rose-300">{loadError}</p>}
        {!loadError && environments === null && <p className="mt-3 text-[12px] text-zinc-500">Loading environments…</p>}
        {environments && environments.length === 0 && <p className="mt-3 text-[12px] text-zinc-300">No environments yet. Create them in {setupLink}, then deploy here.</p>}
        {environment && <div className="mt-3 overflow-hidden rounded-lg border border-white/[0.07]">
          <DeploymentTargetPanel key={environment.id} environment={environment} environments={environments ?? []} identity={identity} mode="deploy" setupLink={setupLink} />
        </div>}
      </section>
    </WorkspaceAuthority.Provider>
  );
}

function DeploymentTargetPanel({ environment, environments, identity, mode = "configure", setupLink }: { environment: EnvironmentListItem; environments: EnvironmentListItem[]; identity: VerifiedDesktopIdentity; mode?: "configure" | "deploy"; setupLink?: ReactNode }) {
  const deployAuthority = authorityFor(identity);
  const environmentId = environment.id;
  const [roleArn, setRoleArn] = useState("");
  const [region, setRegion] = useState("");
  const [ecsCluster, setEcsCluster] = useState("");
  const [ecsService, setEcsService] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveOk, setSaveOk] = useState(false);

  const remembered = deployFormMemory.get(environmentId);
  const [deployRepo, setDeployRepo] = useState(remembered?.repo ?? "");
  const deployOperationRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const [deployRepositories, setDeployRepositories] = useState<Array<{ id: string; displayName: string; provider: string }>>([]);
  const [sourceRef, setSourceRef] = useState(remembered?.sourceRef ?? "main");
  const [sourceKind, setSourceKind] = useState<"branch" | "tag">(remembered?.sourceKind ?? "branch");
  const [pullRequestNumber, setPullRequestNumber] = useState("");
  const [promotedFromExecutionId, setPromotedFromExecutionId] = useState(remembered?.promotedFrom ?? "");
  // Reopening this section keeps what you picked (for this app session), instead of resetting to the first repository.
  useEffect(() => { deployFormMemory.set(environmentId, { repo: deployRepo, sourceRef, sourceKind, promotedFrom: promotedFromExecutionId }); }, [environmentId, deployRepo, sourceRef, sourceKind, promotedFromExecutionId]);
  const [successfulExecutions, setSuccessfulExecutions] = useState<DeploymentExecution[]>([]);
  const [emergencyBypass, setEmergencyBypass] = useState(false);
  const [bypassReason, setBypassReason] = useState("");
  const [stabilityRequired, setStabilityRequired] = useState(false);
  const [stabilityReason, setStabilityReason] = useState("");
  /** Change ticket (Jira issue or ServiceNow change) for environments that require one. */
  const [changeTicket, setChangeTicket] = useState("");
  const [ticketRequired, setTicketRequired] = useState<string | null>(null);
  const [environmentExecutions, setEnvironmentExecutions] = useState<DeploymentExecution[]>([]);
  const [rollbackPrepared, setRollbackPrepared] = useState(false);
  const [checkingReadiness, setCheckingReadiness] = useState(false);
  const [readinessError, setReadinessError] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<{ provenance?: { signer: string; sourceRepository: string; sourceCommit: string; predicateType: string; slsa: boolean }; bypassAgreed?: { soleAdmin: boolean; expiresAt?: string | null }; policyId: string | null; sourceCommitSha: string; pullRequestUrl: string | null; governanceMode: "policy_enforced" | "emergency_bypass"; databaseChanges?: DatabaseChangeEvidence; deployMode?: "image" | "restart" | "workflow"; workflowFile?: string; artifactDigest?: string; blockers?: Array<{ error: string; message?: string; requiredApprovals?: number }>; sbomChange?: SbomChange; risk?: { level: "low" | "medium" | "high" | "critical"; reasons: string[] } } | null>(null);
  const [deploying, setDeploying] = useState(false);
  /** A deployment held until the change window opens. Lives only while the app is open; every gate is checked again when it is sent. */
  const [scheduledDeploy, setScheduledDeploy] = useState<{ at: string; form: string } | null>(null);
  const [nextWindowOpen, setNextWindowOpen] = useState<string | null>(null);
  const [blockingChecks, setBlockingChecks] = useState<Array<{ key: string; name: string; kind: string; stage: string; enforced: boolean }> | "unavailable" | null>(null);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.listBlockingDeploymentChecks()).then((r) => { if (live) setBlockingChecks(r.ok ? r.data.checks : "unavailable"); }, () => { if (live) setBlockingChecks("unavailable"); });
    return () => { live = false; };
  }, []);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [approvalNeeded, setApprovalNeeded] = useState(false);
  /** Emergency bypass in a workspace with more than one owner or admin: a second one must agree. */
  const [bypassAgreementNeeded, setBypassAgreementNeeded] = useState(false);
  const [bypassNote, setBypassNote] = useState<string | null>(null);
  const [approvalReason, setApprovalReason] = useState("");
  const [approvalNote, setApprovalNote] = useState<string | null>(null);
  const [deployOk, setDeployOk] = useState(false);
  const [execution, setExecution] = useState<DeploymentExecution | null>(null);
  const [refreshingExecution, setRefreshingExecution] = useState(false);
  const [observationError, setObservationError] = useState<{ executionId: string; message: string } | null>(null);
  const observationEpoch = useRef(0);
  const executionId = execution?.id;
  const observation = execution ? deploymentObservationState(execution) : null;
  const canObserve = execution?.environmentId === environmentId && observation?.canPoll === true;

  useEffect(() => {
    const epoch = ++observationEpoch.current;
    setRefreshingExecution(false);
    setObservationError(null);
    void Promise.all([
      desktopClient.getDeploymentTarget(environmentId),
      desktopClient.listDeploymentExecutions(),
      desktopClient.listRepositories(),
    ]).then(([result, executions, repositories]) => {
      if (epoch !== observationEpoch.current) return;
      if (result.ok) {
        if (result.data.target) {
          setRoleArn(result.data.target.roleArn);
          setRegion(result.data.target.region);
          setEcsCluster(result.data.target.ecsCluster);
          setEcsService(result.data.target.ecsService);
        }
      } else {
        setLoadError(plainError(result.error));
      }
      if (executions.ok) {
        setExecution(executions.data.executions.find((item) => item.environmentId === environmentId) ?? null);
        setEnvironmentExecutions(executions.data.executions.filter((item) => item.environmentId === environmentId));
        setSuccessfulExecutions(executions.data.executions.filter((item) => item.environmentId !== environmentId && item.status === "completed" && item.conclusion === "success" && Boolean(item.sourceCommitSha)));
      }
      if (repositories.ok) {
        const githubRepositories = repositories.data.repositories.filter((repository) => repository.provider === "github");
        setDeployRepositories(githubRepositories);
        setDeployRepo((current) => current || githubRepositories[0]?.displayName || "");
      }
      setLoaded(true);
    });
    return () => { observationEpoch.current += 1; };
  }, [environmentId]);

  useEffect(() => {
    if (!executionId || !canObserve) return;
    let cancelled = false;
    const observe = async () => {
      const result = await desktopClient.observeDeploymentExecution(executionId);
      if (!cancelled && result.ok) setExecution(result.data);
    };
    void observe();
    const timer = window.setInterval(() => void observe(), 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [executionId, canObserve]);

  async function refreshExecution() {
    if (!executionId) return;
    const epoch = observationEpoch.current;
    setRefreshingExecution(true);
    setObservationError(null);
    try {
      const result = await desktopClient.observeDeploymentExecution(executionId);
      if (epoch !== observationEpoch.current) return;
      if (result.ok) setExecution((current) => current?.id === executionId ? result.data : current);
      else setObservationError({ executionId, message: result.error });
    } catch {
      if (epoch === observationEpoch.current) setObservationError({ executionId, message: "Status could not be refreshed. The recorded outcome is unchanged." });
    } finally {
      if (epoch === observationEpoch.current) setRefreshingExecution(false);
    }
  }

  async function save() {
    setSaving(true); setSaveError(null); setSaveOk(false);
    try {
      const result = await desktopClient.saveDeploymentTarget({ environmentId, roleArn, region, ecsCluster, ecsService });
      if (!result.ok) { setSaveError(plainError(result.error)); return; }
      // A readiness result is only valid for the deployment target that was checked.
      setReadiness(null);
      setSaveOk(true);
      setTimeout(() => setSaveOk(false), 1500);
    } finally {
      setSaving(false);
    }
  }

  /** Ask other owners or admins to approve deploying the commit this ref points to. */
  /** Ask a second owner or admin to agree to this emergency bypass (valid for one hour, this commit only). */
  async function requestBypassAgreement() {
    setBypassNote(null);
    const parsedPullRequestNumber = pullRequestNumber.trim() ? Number(pullRequestNumber) : undefined;
    const preflight = await desktopClient.preflightAwsDeploy({
      repositoryFullName: deployRepo, environmentId, sourceRef, sourceKind, emergencyBypass: true, bypassReason,
      ...(parsedPullRequestNumber !== undefined ? { pullRequestNumber: parsedPullRequestNumber } : {}),
      ...(changeTicket.trim() ? { changeTicket: changeTicket.trim() } : {}),
    });
    if (!preflight.ok) { setBypassNote(humanError(preflight.error, "The commit couldn't be resolved. Check the branch or tag and try again.")); return; }
    const result = await desktopClient.requestDeployApproval({ environmentId, repositoryFullName: deployRepo, commitSha: preflight.data.sourceCommitSha, reason: bypassReason.trim(), kind: "bypass" });
    setBypassNote(result.ok
      ? `Asked for ${preflight.data.sourceCommitSha.slice(0, 12)}. Another owner or admin agrees in the web cockpit under Governance; the agreement is good for one emergency deployment of this commit within an hour.`
      : humanError(result.error, "The request couldn't be sent. Try again."));
  }

  async function requestApproval() {
    setApprovalNote(null);
    const parsedPullRequestNumber = pullRequestNumber.trim() ? Number(pullRequestNumber) : undefined;
    // Check the same deployment the person chose (promotion, PR, ticket); a bare
    // preflight is refused by production policies that only accept promotions.
    const preflight = await desktopClient.preflightAwsDeploy({
      repositoryFullName: deployRepo, environmentId, sourceRef, sourceKind,
      ...(parsedPullRequestNumber !== undefined ? { pullRequestNumber: parsedPullRequestNumber } : {}),
      ...(promotedFromExecutionId ? { promotedFromExecutionId } : {}),
      ...(changeTicket.trim() ? { changeTicket: changeTicket.trim() } : {}),
    });
    if (!preflight.ok) { setApprovalNote(humanError(preflight.error, "The commit to approve couldn't be resolved. Check the branch or tag and try again.")); return; }
    const result = await desktopClient.requestDeployApproval({ environmentId, repositoryFullName: deployRepo, commitSha: preflight.data.sourceCommitSha, reason: approvalReason.trim() });
    setApprovalNote(result.ok
      ? `Approval requested for ${preflight.data.sourceCommitSha.slice(0, 12)}. The environment's approvers (owners and admins, or its approver group) approve it in the web cockpit under Governance; it then covers one deployment of this commit for 24 hours.`
      : humanError(result.error, "The approval request couldn't be sent. Try again."));
  }

  async function triggerDeploy() {
    setDeploying(true); setDeployError(null); setDeployOk(false);
    try {
      const parsedPullRequestNumber = pullRequestNumber.trim() ? Number(pullRequestNumber) : undefined;
      if (parsedPullRequestNumber !== undefined && (!Number.isInteger(parsedPullRequestNumber) || parsedPullRequestNumber <= 0)) {
        setDeployError("Pull request number must be a positive whole number.");
        return;
      }
      const fingerprint = JSON.stringify({ repositoryFullName: deployRepo, environmentId, sourceRef, sourceKind, parsedPullRequestNumber, promotedFromExecutionId, emergencyBypass, bypassReason, changeTicket: changeTicket.trim() });
      if (deployOperationRef.current?.fingerprint !== fingerprint) {
        deployOperationRef.current = { fingerprint, key: crypto.randomUUID() };
      }
      const result = await desktopClient.triggerAwsDeploy({
        repositoryFullName: deployRepo,
        environmentId,
        sourceRef,
        sourceKind,
        ...(parsedPullRequestNumber !== undefined ? { pullRequestNumber: parsedPullRequestNumber } : {}),
        ...(promotedFromExecutionId ? { promotedFromExecutionId } : {}),
        ...(emergencyBypass ? { emergencyBypass: true, bypassReason } : {}),
        ...(stabilityRequired && stabilityReason.trim() ? { stabilityReason: stabilityReason.trim() } : {}),
        ...(changeTicket.trim() ? { changeTicket: changeTicket.trim() } : {}),
        idempotencyKey: deployOperationRef.current.key,
      });
      if (!result.ok && result.error.startsWith("change_ticket_")) setTicketRequired((current) => current ?? "a");
      if (!result.ok && result.error === "stability_warning_active") setStabilityRequired(true);
      setNextWindowOpen(result.ok ? null : nextOpeningAfterRefusal(result.error, environment.changeWindowRule ?? null, new Date()));
      setApprovalNeeded(!result.ok && result.error === "deploy_approval_required");
      setBypassAgreementNeeded(!result.ok && result.error === "bypass_second_person_required");
      if (!result.ok) {
        setDeployError(result.error === "deploy_approval_required"
          ? "This environment needs approval from its approvers before this commit can be deployed. Request approval below; after it's approved, deploy again. Nothing was dispatched."
          : result.error === "deployment_outcome_unknown"
          ? "Deployment outcome unconfirmed. The provider may have accepted it; its hold is retained. Review the external outcome before retrying."
          : result.error === "deployment_already_in_progress"
            ? "This deployment is still in progress or awaiting outcome verification. Its hold prevents another dispatch."
            : result.error === "deployment_checks_blocking"
              ? "Blocking deployment checks have not passed for this commit: an earlier-stage check has no passing result, or a Verify check failed after an earlier deploy. Fix and rerun them, or review them in Control → Checks. Nothing was dispatched."
              : result.error === "previous_ring_not_deployed"
                ? "This environment is in a later ring. Deploy this commit successfully to an environment in the previous ring first. Nothing was dispatched."
              : result.error === "stability_warning_active"
                ? "Recent releases are failing far more often than usual, so production deployments need a reason. Enter it below and deploy again. Nothing was dispatched."
              : result.error === "error_budget_exhausted"
                ? "A production service has spent its whole error budget, so feature deployments are paused until it recovers. Ship the reliability fix through the audited emergency bypass, or wait. Nothing was dispatched."
              : result.error === "slo_storage_unavailable"
                ? "This environment's error budget could not be read, so nothing was dispatched. Try again shortly."
              : result.error === "outside_change_window"
                ? "This environment's change window is closed right now. Its next opening is shown under the environment's change window. Nothing was dispatched."
              : result.error === "deployment_freeze_active"
                ? "A deployment freeze is active for this environment. Nothing was dispatched; production emergencies can use the audited bypass."
              : result.error === "change_window_unreadable"
                ? "This environment's change window rule cannot be read, so deployments are refused until an admin fixes it in Settings. Nothing was dispatched."
              : result.error === "ring_gate_unavailable"
                ? "Ring tags could not be checked, so nothing was dispatched. Try again shortly."
              : result.error === "deployment_checks_unavailable"
                ? "Deployment checks could not be read, so nothing was dispatched. Try again shortly."
              : result.error === "github_not_connected"
                ? "Connect the V19 GitHub App to this workspace (Settings → Integrations → GitHub) before deploying. Nothing was dispatched."
              : result.error === "deployment_target_not_configured"
                ? "This environment has no deployment target yet. Add one under Settings → Environments. Nothing was dispatched."
              : result.error === "production_bypass_forbidden"
                ? "Only owners and admins can use the emergency production bypass. Nothing was dispatched."
              : result.error === "production_bypass_reason_required"
                ? "Enter a reason of at least 10 characters for the emergency bypass. Nothing was dispatched."
              : result.error === "production_bypass_only"
                ? "The emergency bypass is only for production environments. Nothing was dispatched."
              : result.error === "production_bypass_audit_unavailable"
                ? "The emergency bypass could not be recorded in the audit log, so nothing was dispatched. Try again shortly."
              : result.error === "environment_not_found"
                ? "This environment no longer exists. Refresh Settings → Environments. Nothing was dispatched."
              : result.error === "dispatch_failed"
                ? "GitHub didn't accept the deployment workflow run. Check the workflow file and the GitHub App's access to the repository, then try again."
              : result.error === "branch_policy_promotion_artifact_unverified"
                ? "This branch must be promoted from an earlier environment, and the build from that environment couldn't be verified. Deploy it there first. Nothing was dispatched."
              : result.error === "invalid_payload" || result.error === "idempotency_key_required"
                ? "The deployment request was incomplete. Update V19 to the latest version and try again. Nothing was dispatched."
              : result.error === "governance_execution_coverage_unavailable"
                ? "V19 could not confirm the GitHub connection and workspace controls for this deployment, so nothing was dispatched. Check the GitHub App connection and try again."
                : humanError(result.error, "V19 refused this deployment. Nothing was dispatched."));
        return;
      }
      deployOperationRef.current = null;
      setDeployOk(true);
      setExecution(result.data.execution ? { ...result.data.execution, evidence: result.data.evidence ?? result.data.execution.evidence } : null);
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
  }, [scheduledDeploy, deployFormKey]);

  async function checkReadiness() {
    // A fresh check replaces the last refusal (for example a certificate that has since been fixed).
    setCheckingReadiness(true); setReadinessError(null); setReadiness(null); setDeployError(null);
    try {
      const parsedPullRequestNumber = pullRequestNumber.trim() ? Number(pullRequestNumber) : undefined;
      if (parsedPullRequestNumber !== undefined && (!Number.isInteger(parsedPullRequestNumber) || parsedPullRequestNumber <= 0)) {
        setReadinessError("Pull request number must be a positive whole number.");
        return;
      }
      const result = await desktopClient.preflightAwsDeploy({
        repositoryFullName: deployRepo,
        environmentId,
        sourceRef,
        sourceKind,
        ...(parsedPullRequestNumber !== undefined ? { pullRequestNumber: parsedPullRequestNumber } : {}),
        ...(promotedFromExecutionId ? { promotedFromExecutionId } : {}),
        ...(emergencyBypass ? { emergencyBypass: true, bypassReason } : {}),
        ...(changeTicket.trim() ? { changeTicket: changeTicket.trim() } : {}),
      });
      if (!result.ok) { setReadinessError(humanError(result.error, "This deployment isn't ready, and V19 couldn't say why. Try again shortly.")); return; }
      setReadiness(result.data);
      // Readiness is the latest word on the bypass agreement: show the request only while it's still missing.
      if (emergencyBypass) setBypassAgreementNeeded((result.data.blockers ?? []).some((b) => b.error === "bypass_second_person_required"));
      setTicketRequired(result.data.changeTicketRequired ?? null);
      if (result.data.blockers?.some((b) => b.error === "deploy_approval_required")) setApprovalNeeded(true);
    } finally {
      setCheckingReadiness(false);
    }
  }

  if (!loaded) return <div className="px-4 py-3 text-[12px] text-zinc-500">Loading deploy target…</div>;
  if (loadError) return <div className="px-4 py-3 text-[12px] text-rose-300">{loadError}</div>;

  const rollbackTarget = deployRepo ? findRollbackTarget(environmentExecutions, environmentId, deployRepo) : null;
  const prepareRollback = (ref: string, kind: "branch" | "tag") => { setSourceRef(ref); setSourceKind(kind); setPullRequestNumber(""); setPromotedFromExecutionId(""); setReadiness(null); setRollbackPrepared(true); };
  return (
    <div className="border-t border-white/4 bg-black/20 px-4 py-3.5 space-y-3">
      {mode === "configure" && <>
      <div className="rounded-lg border border-white/[0.07] bg-white/2.5 px-3 py-2.5 text-[12px] text-zinc-400">
        <span className="font-medium text-zinc-200">{environment.name}</span> deploys only to <span className="font-mono text-zinc-300">{region || "region"} / {ecsCluster || "cluster"} / {ecsService || "service"}</span>.
        {environment.tier === "prod" ? " Production stays blocked until the full promotion evidence is valid." : " Changes remain isolated from production."}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <LabeledInput label="Role ARN" placeholder="arn:aws:iam::123456789012:role/axiom-deploy" value={roleArn} onChange={setRoleArn} />
        <LabeledInput label="Region" placeholder="us-east-2" value={region} onChange={setRegion} />
        <LabeledInput label="ECS cluster" placeholder="axiom-prod-cluster" value={ecsCluster} onChange={setEcsCluster} />
        <LabeledInput label="ECS service" placeholder="axiom-web-service" value={ecsService} onChange={setEcsService} />
      </div>
      <div className="flex items-center gap-3">
        <button data-help-id="settings.workspace.deploy-target-save" type="button" onClick={() => void save()} disabled={saving || !roleArn || !region || !ecsCluster || !ecsService} className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50">
          {saving ? "Saving…" : "Save deploy target"}
        </button>
        {saveOk && <span className="text-[12px] text-emerald-300">Saved</span>}
      </div>
      {saveError && <p role="alert" className="text-[12px] text-rose-300">{saveError}</p>}

      <ServiceTargetsEditor environmentId={environmentId} repositories={deployRepositories.map((r) => r.displayName)} onChanged={() => setReadiness(null)} />
      <WorkflowTargetsEditor environmentId={environmentId} repositories={deployRepositories.map((r) => r.displayName)} otherEnvironments={environments.filter((e) => e.id !== environmentId && !e.archivedTenant).map((e) => ({ id: e.id, name: e.name }))} onChanged={() => setReadiness(null)} onRepositoryRegistered={(repository) => { setDeployRepositories((current) => current.some((r) => r.id === repository.id) ? current : [...current, repository]); setDeployRepo((current) => current || repository.displayName); }} />
      </>}

      <div className={mode === "configure" ? "mt-2 border-t border-white/4 pt-3" : undefined}>
        <p className="mb-2 text-[11px] text-zinc-500">
          {mode === "configure"
            ? "V19 checks every gate, then starts this environment's deploy for the repository: your own workflow if you added a workflow target above, an image target if you set one, otherwise the bundled AWS ECS workflow (.github/workflows/axiom-deploy-aws-ecs.yml, which only restarts the ECS service). Check readiness shows which one will run."
            : <>V19 runs this environment's deploy for the repository: your own workflow, an image target, or the bundled AWS ECS restart. Check readiness shows which one will run. Where each environment deploys is set in {setupLink ?? "Settings → Environments"}.</>}
        </p>
        <div className="grid grid-cols-2 items-end gap-3 xl:grid-cols-[1.4fr_1fr_0.65fr_0.65fr_auto_auto]">
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Repository</span>
            <select data-help-id="settings.workspace.deploy-repository" value={deployRepo} onChange={(event) => { setDeployRepo(event.target.value); setReadiness(null); }} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              {deployRepositories.length === 0 && <option value="">Register a GitHub repository first</option>}
              {deployRepositories.map((repository) => <option key={repository.id} value={repository.displayName}>{repository.displayName}</option>)}
            </select>
          </label>
          <LabeledInput label="Workflow source branch or tag" placeholder="main or v1.2.3" value={sourceRef} onChange={(value) => { setSourceRef(value); setReadiness(null); setRollbackPrepared(false); }} />
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Source type</span>
            <select data-help-id="settings.workspace.deploy-source-kind" value={sourceKind} onChange={(event) => { setSourceKind(event.target.value as "branch" | "tag"); setReadiness(null); }} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              <option value="branch">Branch</option>
              <option value="tag">Tag</option>
            </select>
          </label>
          <LabeledInput label="PR number (found automatically if one merged PR made this commit)" placeholder="optional" value={pullRequestNumber} onChange={(value) => { setPullRequestNumber(value); setReadiness(null); }} />
          <button data-help-id="settings.workspace.deploy-readiness" type="button" onClick={() => void checkReadiness()} disabled={!deployAuthority.canDeploy || checkingReadiness || deploying || !deployRepo || !sourceRef.trim()} className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50 shrink-0">
            {checkingReadiness ? "Checking…" : "Check readiness"}
          </button>
          <button data-help-id="settings.workspace.deploy-dispatch" type="button" onClick={() => void triggerDeploy()} disabled={!deployAuthority.canDeploy || deploying || !deployRepo.includes("/") || !sourceRef.trim() || !readiness || (emergencyBypass && bypassReason.trim().length < 20)} title={readiness ? "Dispatch the policy-checked workflow; artifact release remains unverified" : "Check workflow policy before dispatch"} className="inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/8 px-3 py-2 text-xs text-emerald-200 hover:bg-emerald-500/[0.14] disabled:opacity-50 shrink-0">
            {deploying ? "Dispatching…" : "Dispatch workflow"}
          </button>
        </div>
        {environment.changeWindowRule != null && <p data-testid="deploy-window-status" className="mt-3 text-[11px] text-zinc-400">Change window: {windowStatusText(environment.changeWindowRule, new Date())}</p>}
        {environment.tier !== "dev" && <p className="mt-3 text-[11px] text-zinc-500">To promote, pick the earlier deployment below. With a workflow or image target V19 requires the same commit and the same build digest that passed there, so CI must report a build-once digest; the bundled ECS restart workflow can't be promoted this way.</p>}
        {environment.tier !== "dev" && (
          <label className="mt-3 block">
            <span className="mb-1 block text-[11px] text-zinc-500">Promote from an earlier deployment</span>
            <select data-help-id="settings.workspace.deploy-prior-receipt" value={promotedFromExecutionId} onChange={(event) => { setPromotedFromExecutionId(event.target.value); setReadiness(null); }} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              <option value="">Choose a successful deployment…</option>
              {successfulExecutions.map((item) => {
                const sourceEnvironment = environments.find((candidate) => candidate.id === item.environmentId);
                return <option key={item.id} value={item.id}>{sourceEnvironment?.name ?? "Prior environment"} · {item.repositoryFullName} · {item.sourceCommitSha?.slice(0, 12)}</option>;
              })}
            </select>
          </label>
        )}
        {environment.tier === "prod" && identity.capabilities?.includes("deploy:production_bypass") && (
          <div className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/4 p-3">
            <label className="flex items-start gap-2 text-xs text-amber-200">
              <input data-help-id="settings.workspace.deploy-emergency-bypass" type="checkbox" checked={emergencyBypass} onChange={(event) => { setEmergencyBypass(event.target.checked); setReadiness(null); }} className="mt-0.5" />
              <span><strong>Emergency production bypass</strong><br /><span className="text-amber-200/70">Skips normal promotion evidence. Admin-only, reason required, and permanently audited.</span></span>
            </label>
            {emergencyBypass && <textarea data-help-id="settings.workspace.deploy-bypass-reason" aria-label="Emergency bypass reason" value={bypassReason} onChange={(event) => { setBypassReason(event.target.value); setReadiness(null); }} placeholder="Explain the incident and why the normal release path cannot be used (minimum 20 characters)." className="mt-3 min-h-20 w-full rounded-lg border border-amber-500/20 bg-black/30 px-3 py-2 text-xs text-zinc-200 outline-hidden" />}
          </div>
        )}
        {ticketRequired && <label className="mt-3 block text-xs text-zinc-400">{ticketRequired === "servicenow" ? "ServiceNow change number (for example CHG0012345)" : ticketRequired === "jira" ? "Jira change ticket (for example OPS-123)" : "Change ticket"}. It must be approved in your change system for this environment.
          <input data-help-id="settings.workspace.deploy-change-ticket" value={changeTicket} onChange={(event) => setChangeTicket(event.target.value)} spellCheck={false} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-zinc-200 outline-hidden" />
        </label>}
        {stabilityRequired && <textarea data-help-id="settings.workspace.deploy-stability-reason" aria-label="Reason to deploy during the stability warning" value={stabilityReason} onChange={(event) => setStabilityReason(event.target.value)} placeholder="Why this production deployment should go out now (at least 10 characters). It is recorded in the audit log." className="mt-3 min-h-16 w-full rounded-lg border border-amber-500/20 bg-black/30 px-3 py-2 text-xs text-zinc-200 outline-hidden" />}
        {deployRepo && rollbackTarget && <RollbackCard target={rollbackTarget} resolvedCommit={readiness?.sourceCommitSha ?? null} active={rollbackPrepared} onPrepare={prepareRollback} />}
        <BlockingChecksNote checks={blockingChecks} commit={readiness?.sourceCommitSha ?? null} bypass={emergencyBypass} />
        {readiness?.databaseChanges && <DatabaseChangesNote evidence={readiness.databaseChanges} />}
        {readiness?.provenance && <p className="text-[12px] text-zinc-300">Provenance: {readiness.provenance.slsa ? "SLSA build provenance" : "signed attestation"} verified with Sigstore. Built by <span className="font-mono">{readiness.provenance.signer.replace(/^https:\/\/github\.com\//, "")}</span> from <span className="font-mono">{readiness.provenance.sourceRepository.replace(/^https:\/\/github\.com\//, "")}</span> at <span className="font-mono">{readiness.provenance.sourceCommit.slice(0, 7)}</span>.</p>}
        {readiness && !readiness.provenance && readiness.artifactDigest && <p className="text-[12px] text-zinc-500">Provenance: no verified build attestation was reported for this image. Add a required signer to the build-once check to require one.</p>}
        {readiness?.sbomChange && <SbomChangeNote change={readiness.sbomChange} />}
        {readinessError && <p role="alert" className="mt-2 text-[12px] text-rose-300">{readinessError}</p>}
        {readiness?.risk && <p aria-label="Deployment risk" className={`mt-2 text-[12px] ${readiness.risk.level === "critical" || readiness.risk.level === "high" ? "text-amber-200" : "text-zinc-400"}`}>Risk: <span className="font-medium capitalize">{readiness.risk.level}</span>{readiness.risk.reasons.length > 0 ? ` (${readiness.risk.reasons.join("; ")})` : ""}</p>}
        {readiness?.blockers && readiness.blockers.length > 0 && (
          <ul aria-label="What still blocks this deployment" className="mt-2 space-y-1 rounded-lg border border-amber-500/20 bg-amber-500/6 px-3 py-2 text-[12px] text-amber-200">
            {readiness.blockers.map((b) => <li key={b.error}>{b.error === "deploy_approval_required" ? (b.message ?? `Needs ${b.requiredApprovals ?? 1} approval${(b.requiredApprovals ?? 1) === 1 ? "" : "s"} from owners or admins other than you. Request approval below.`) : b.error === "stability_reason_required" ? "Recent releases are failing more than usual; you'll be asked for a reason when you deploy." : b.message ?? humanError(b.error, "This deployment is blocked by a workspace rule.")}</li>)}
          </ul>
        )}
        {readiness && (
          <div className="mt-2 rounded-lg border border-emerald-500/20 bg-emerald-500/6 px-3 py-2 text-[12px] text-emerald-200">
            Workflow policy check passed for source <span className="font-mono">{readiness.sourceCommitSha.slice(0, 12)}</span>
            {readiness.governanceMode === "emergency_bypass" ? " · emergency admin bypass will be audited" : readiness.policyId ? " · configured branch policy satisfied" : ` · ${environment.name} target verified`}
            {readiness.deployMode === "workflow" && <> · runs <span className="font-mono">{readiness.workflowFile}</span>{readiness.artifactDigest ? <> with build <span className="font-mono">{readiness.artifactDigest.slice(0, 19)}…</span></> : null}</>}
            {readiness.deployMode === "image" && readiness.artifactDigest && <> · deploys image <span className="font-mono">{readiness.artifactDigest.slice(0, 19)}…</span> built for this commit</>}
            {readiness.pullRequestUrl && <> · <button data-help-id="settings.workspace.deploy-verified-pr-link" type="button" onClick={() => void open(readiness.pullRequestUrl!)} className="underline underline-offset-2">verified pull request</button></>}
          </div>
        )}
        {execution && execution.environmentId === environmentId && <ReleaseHealthPanel key={execution.id} defaultRelease={execution.sourceRef ?? ""} commit={execution.sourceCommitSha} rollback={rollbackTarget?.kind === "target" ? { commit: rollbackTarget.to.sourceCommitSha!, prepare: () => prepareRollback(rollbackTarget.to.sourceRef!, rollbackTarget.to.sourceKind === "tag" ? "tag" : "branch") } : null} />}
        {deployOk && !execution && <p className="text-[12px] text-amber-300">Workflow dispatched, but tracking could not be saved. Open GitHub Actions to verify the outcome.</p>}
        {deployError && <p role="alert" className="text-[12px] text-rose-300">{deployError}</p>}
        {approvalNeeded && (
          <div className="space-y-2 rounded-md border border-white/10 p-3">
            <label className="block text-[12px] text-zinc-300">Why this deployment is needed (at least 10 characters)
              <textarea value={approvalReason} onChange={(e) => setApprovalReason(e.target.value)} rows={2} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-[12px] text-zinc-100" />
            </label>
            <button type="button" className="rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10 disabled:opacity-50" disabled={approvalReason.trim().length < 10} onClick={() => void requestApproval()}>Request approval</button>
            {approvalNote && <p role="status" className="text-[12px] text-zinc-300">{approvalNote}</p>}
          </div>
        )}
        {emergencyBypass && readiness?.bypassAgreed && !bypassAgreementNeeded && (
          <p role="status" className="text-[12px] text-zinc-300">{readiness.bypassAgreed.soleAdmin
            ? "You are the only owner or admin, so this bypass doesn't need a second person. It is still recorded with your reason."
            : `A second owner or admin agreed to this bypass for this commit${readiness.bypassAgreed.expiresAt ? `; the agreement can be used until ${new Date(readiness.bypassAgreed.expiresAt).toLocaleString()}` : ""}. Deploy to use it.`}</p>
        )}
        {bypassAgreementNeeded && (
          <div className="space-y-2 rounded-md border border-amber-500/20 p-3">
            <p className="text-[12px] text-zinc-300">An emergency bypass needs a second owner or admin to agree. Your reason above goes with the request.</p>
            <button type="button" className="rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10 disabled:opacity-50" disabled={bypassReason.trim().length < 20} onClick={() => void requestBypassAgreement()}>Ask a second owner or admin</button>
            {bypassNote && <p role="status" className="text-[12px] text-zinc-300">{bypassNote}</p>}
          </div>
        )}
        {!scheduledDeploy && nextWindowOpen && !deploying && <button data-help-id="settings.deploy.schedule-window" type="button" onClick={() => { setScheduledDeploy({ at: nextWindowOpen, form: deployFormKey }); setDeployError(null); }} className="self-start rounded-lg border border-white/15 px-3 py-1.5 text-[12px] text-zinc-200 hover:bg-white/5">Deploy when the window opens ({new Date(nextWindowOpen).toUTCString().replace(":00 GMT", " UTC")})</button>}
        {scheduledDeploy && <p role="status" className="text-[12px] text-zinc-300">Scheduled for {new Date(scheduledDeploy.at).toUTCString().replace(":00 GMT", " UTC")}. Keep V19 open and signed in: it sends this deployment then, and every gate (policy, checks, rings, window, approvals) is checked again. <button type="button" onClick={() => setScheduledDeploy(null)} className="underline underline-offset-2">Cancel</button></p>}
        {execution && execution.environmentId === environmentId && (
          <div className="mt-3 rounded-lg border border-white/[0.07] bg-white/2.5 p-3 text-[12px]">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-medium text-zinc-200">{execution.repositoryFullName}</p>
                {execution.sourceRef && (
                  <p className="mt-1 font-mono text-[10px] text-zinc-500">
                    {execution.sourceKind ?? "ref"} {execution.sourceRef}
                    {execution.sourceCommitSha ? ` · ${execution.sourceCommitSha.slice(0, 12)}` : ""}
                    {execution.branchPolicyId ? " · policy enforced" : ""}
                  </p>
                )}
                <p className="mt-1 text-zinc-500">
                  {observation?.label}
                </p>
                <DeploymentWorkflowEvidence execution={execution} />
                {!observation?.canPoll && execution.status !== "completed" && <p className="mt-1 text-zinc-500">Refresh the recorded status after reviewing the provider outcome. This does not dispatch or retry a deployment.</p>}
                {observationError?.executionId === execution.id && <p role="alert" className="mt-1 text-rose-300">{observationError.message}</p>}
              </div>
              <button data-help-id="settings.workspace.deploy-status-refresh" type="button" onClick={() => void refreshExecution()} disabled={refreshingExecution} className="rounded-md border border-white/10 px-2.5 py-1.5 text-zinc-300 hover:bg-white/6 disabled:opacity-50">{refreshingExecution ? "Refreshing…" : "Refresh status"}</button>
              {execution.workflowUrl && (
                <button data-help-id="settings.workspace.deploy-evidence-link" type="button" onClick={() => void open(execution.workflowUrl!)} className="rounded-md border border-white/10 px-2.5 py-1.5 text-zinc-300 hover:bg-white/6">
                  View evidence ↗
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Enterprise identity — docs/ENTERPRISE_IDENTITY_DESIGN.md. Config
 * management only: nothing here makes SSO live. A connected provider
 * starts and stays "pending" until a real metadata exchange + test
 * assertion ships in a later phase — this view never implies a
 * provider is active just because it was saved.
 */
interface IdentityProviderListItem {
  id: string; protocol: string; status: string; issuerOrEntityId: string; managedDomains: string[]; requireMfaClaim: boolean; revokedAt: string | null;
  oidcClientId?: string | null; clientSecretSet?: boolean; lastTestAssertionAt?: string | null; enforceSso?: boolean;
  domainVerification?: Array<{ domain: string; record: string; value: string; verified: boolean }>;
}

function IdentitySection({ identity }: { identity?: VerifiedDesktopIdentity }) {
  const canAdminister = identity ? authorityFor(identity).canAdminister : true;
  const [providers, setProviders] = useState<IdentityProviderListItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(() => {
    void desktopClient.listIdentityProviders().then((result) => {
      if (result.ok) { setProviders(result.data.providers); setLoadError(null); }
      else setLoadError(plainError(result.error));
    });
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <SectionHeading title="Identity" detail="Company sign-in through your identity provider (OIDC or SAML) and SCIM provisioning. A connection signs no one in until its client is set, every domain is verified, a test sign-in passes and you activate it." />
      {loadError && <p role="alert" className="mb-4 text-[12px] text-rose-300">{loadError}</p>}
      <Group label="Configured identity providers">
        {providers === null && loadError === null && <ActionRow title="Loading…" detail="Checking configured providers." action={null} />}
        {providers !== null && providers.length === 0 && <ActionRow title="No identity provider configured" detail="Add one below. It stays pending, and sign-in is unaffected, until you finish the setup steps and activate it." action={null} />}
        {(providers ?? []).map((p) => (
          <ActionRow
            key={p.id}
            title={`${p.protocol.toUpperCase()} — ${p.issuerOrEntityId}`}
            detail={`${p.status}${p.revokedAt ? " · revoked" : ""} · domains: ${p.managedDomains.join(", ")}${p.requireMfaClaim ? " · MFA required" : ""}${p.enforceSso ? " · company sign-in required" : ""}`}
            action={!p.revokedAt ? <RevokeProviderButton id={p.id} onRevoked={load} /> : null}
          />
        ))}
      </Group>
      {!canAdminister && <p role="note" className="mb-3 text-[12px] text-zinc-400">You can see this workspace's company sign-in setup. Only owners and admins can change it.</p>}
      <fieldset disabled={!canAdminister} className="contents">
      {(providers ?? []).filter((p) => (p.protocol === "oidc" || p.protocol === "saml") && !p.revokedAt && p.status !== "revoked").map((p) => <OidcSetupPanel key={p.id} provider={p} onChanged={load} />)}
      <NewIdentityProviderForm onCreated={load} />
      <ScimPreviewPanel />
      </fieldset>
    </div>
  );
}

/** The steps that make a company OIDC or SAML connection usable: client (OIDC), domains, test, activate. */
function OidcSetupPanel({ provider, onChanged }: { provider: IdentityProviderListItem; onChanged: () => void }) {
  const [clientId, setClientId] = useState(provider.oidcClientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [testEmail, setTestEmail] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  async function run(step: string, fn: () => Promise<{ ok: boolean; error?: string }>, done: string) {
    setBusy(step); setMessage(null);
    try {
      const r = await fn();
      setMessage(r.ok ? done : humanError(r.error, "That step did not complete."));
      if (r.ok) onChanged();
    } finally { setBusy(null); }
  }
  const inputClass = "w-full rounded-md border border-white/10 bg-black/30 px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder:text-zinc-600";
  const button = "rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10 disabled:opacity-50";
  const testAge = provider.lastTestAssertionAt ? Date.now() - new Date(provider.lastTestAssertionAt).getTime() : null;
  return (
    <Group label={`Set up company sign-in: ${provider.issuerOrEntityId}`}>
      <div className="space-y-4 px-4 py-3.5 text-xs text-zinc-400">
        {provider.protocol === "saml" ? (
          <div className="space-y-1">
            <p className="text-zinc-200">1. Add V19 to your identity provider</p>
            <p>Service provider metadata: <code className="select-all break-all text-zinc-200">{`${cockpitOrigin()}/api/sso/saml/${provider.id}/metadata`}</code></p>
            <p>Entity ID is the same URL. Reply (ACS) URL: <code className="select-all text-zinc-200">{`${cockpitOrigin()}/api/sso/saml/acs`}</code>. Send the email as the NameID and sign the assertion.</p>
          </div>
        ) : <>
        <p>Register this redirect URI with your identity provider: <code className="select-all text-zinc-200">{`${cockpitOrigin()}/api/sso/oidc/callback`}</code></p>
        <div className="space-y-2">
          <p className="text-zinc-200">1. Client {provider.clientSecretSet ? "(secret set)" : ""}</p>
          <input aria-label="OIDC client ID" className={inputClass} placeholder="Client ID" value={clientId} onChange={(e) => setClientId(e.target.value)} />
          <input aria-label="OIDC client secret" type="password" autoComplete="off" className={inputClass} placeholder={provider.clientSecretSet ? "New client secret" : "Client secret"} value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} />
          <button type="button" className={button} disabled={busy !== null || !clientId.trim() || !clientSecret} onClick={() => void run("client", async () => { const r = await desktopClient.setIdentityProviderOidcClient(provider.id, { clientId: clientId.trim(), clientSecret }); setClientSecret(""); return r; }, "Client saved. Run a new test sign-in.")}>{busy === "client" ? "Saving…" : "Save client"}</button>
        </div>
        </>}
        <div className="space-y-2">
          <p className="text-zinc-200">2. Prove each domain with a DNS TXT record</p>
          <ul className="space-y-1">
            {(provider.domainVerification ?? []).map((d) => (
              <li key={d.domain} className="break-all"><span className={d.verified ? "text-emerald-300" : "text-zinc-300"}>{d.verified ? "Verified" : "Not verified"}</span> · <code>{d.record}</code> TXT <code className="select-all text-zinc-200">{d.value}</code></li>
            ))}
          </ul>
          <button type="button" className={button} disabled={busy !== null} onClick={() => void run("domains", () => desktopClient.verifyIdentityProviderDomains(provider.id), "Domain records checked.")}>{busy === "domains" ? "Checking…" : "Verify domains"}</button>
        </div>
        <div className="space-y-2">
          <p className="text-zinc-200">3. Test sign-in {testAge !== null && testAge < 86_400_000 ? "(passed in the last 24 hours)" : ""}</p>
          <input aria-label="Work email for the test" className={inputClass} placeholder="you@company.com" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} />
          <button type="button" className={button} disabled={busy !== null || !testEmail.includes("@")} onClick={() => void run("test", async () => { const r = await desktopClient.testIdentityProvider(provider.id, testEmail.trim()); if (r.ok) await openExternal(r.data.redirectUrl); return r; }, "Finish the test in your browser, then come back and refresh.")}>{busy === "test" ? "Opening…" : "Test in browser"}</button>
        </div>
        <div className="space-y-2">
          <p className="text-zinc-200">4. Activate {provider.status === "active" ? "(active)" : ""}</p>
          <button type="button" className={button} disabled={busy !== null || provider.status === "active"} onClick={() => void run("activate", () => desktopClient.activateIdentityProvider(provider.id), "Company sign-in is active.")}>{busy === "activate" ? "Activating…" : "Activate"}</button>
        </div>
        {provider.status === "active" && (
          <div className="space-y-2">
            <p className="text-zinc-200">5. Require company sign-in {provider.enforceSso ? "(on)" : "(off)"}</p>
            <p>When on, people with an email on a verified domain can only sign in through your identity provider; password, Google, GitHub and GitLab sign-in are refused for them. Workspace owners can still use their usual sign-in, so a broken identity provider can&apos;t lock you out. Only owners can change this.</p>
            <button type="button" className={button} disabled={busy !== null} onClick={() => void run("enforce", () => desktopClient.setIdentityProviderEnforcement(provider.id, !provider.enforceSso), provider.enforceSso ? "Other sign-in methods are allowed again." : "Company sign-in is now required for your verified domains.")}>{busy === "enforce" ? "Saving…" : provider.enforceSso ? "Stop requiring company sign-in" : "Require company sign-in"}</button>
          </div>
        )}
        {message && <p role="status" className="text-zinc-300">{message}</p>}
      </div>
    </Group>
  );
}

const ENTERPRISE_ERRORS: Record<string, string> = {
  workspace_owner_required: "Only this workspace's owner can do that.",
  workspace_already_in_enterprise: "This workspace already belongs to an enterprise.",
  code_expired_or_used: "That link code has expired or was already used. Ask for a new one.",
  code_invalid: "That is not a link code.",
  enterprise_admin_required: "Only enterprise admins can do that.",
  enterprise_owner_required: "Only the enterprise owner can add admins.",
  not_a_member_of_a_linked_workspace: "That person must be a member of a workspace in this enterprise.",
};

/** One admin view across several workspaces. Linking needs both sides; the enterprise sees summaries only. */
const CHAT_ERRORS: Record<string, string> = {
  workspace_admin_required: "Only a workspace owner or admin can choose the channel.",
  invalid_channel_id: "Use the channel ID from Slack (it starts with C), not the channel name.",
};

function ChatApprovalsSection() {
  const [state, setState] = useState<Awaited<ReturnType<typeof desktopClient.chatApprovals>> | null>(null);
  const [issued, setIssued] = useState<{ command: string; expiresAt: string } | null>(null);
  const [teamsIssued, setTeamsIssued] = useState<{ command: string; expiresAt: string } | null>(null);
  const [channel, setChannel] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(() => { void desktopClient.chatApprovals().then((r) => { setState(r); if (r.ok) setChannel(r.data.slack.channelId ?? ""); }); }, []);
  useEffect(() => { load(); }, [load]);
  const say = (r: { ok: boolean; error?: string }, done: string) => { setMessage(r.ok ? done : CHAT_ERRORS[r.error ?? ""] ?? "That did not complete."); if (r.ok) load(); };
  const input = "w-full rounded-md border border-white/10 bg-black/30 px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder:text-zinc-600";
  const button = "rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10 disabled:opacity-50";
  const d = state?.ok ? state.data : null;
  const linked = d?.slack.linked ?? [];
  return (
    <div className="mt-8">
      <SectionHeading title="Approve from chat" detail="Vote on approval requests from Slack or Microsoft Teams. Your vote is recorded as your V19 account and counts once, in Slack or here. Your current role is checked on every vote, and coding changes are still reviewed in V19." />
      <Group label="Slack">
        <div className="space-y-3 px-4 py-3.5 text-xs text-zinc-400">
          {!d ? <p>Checking Slack…</p> : !d.slack.configured ? <p>Slack approvals are not switched on for this V19 service yet.</p> : !d.slack.connected ? <p>Connect Slack under Integrations first.</p> : <>
            {linked.length ? <p>Linked to Slack user <span className="text-zinc-200">{linked.map((l) => l.externalUserId).join(", ")}</span>.</p> : <p>Not linked. Create a code, then type the command in any Slack channel or direct message.</p>}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={button} onClick={() => void desktopClient.createChatLinkCode().then((r) => { if (r.ok) setIssued(r.data); say(r, "Code created. It works once, for ten minutes."); })}>{linked.length ? "Link another Slack account" : "Create link code"}</button>
              {issued && <code className="select-all text-zinc-200">{issued.command}</code>}
              {linked.length > 0 && <button type="button" className={button} onClick={() => void desktopClient.unlinkChat().then((r) => say(r, "Slack unlinked."))}>Unlink</button>}
            </div>
            {d.canManageChannel && <div className="flex gap-2">
              <input aria-label="Slack channel ID for approval requests" className={input} placeholder="Channel ID, such as C0123456789" value={channel} onChange={(e) => setChannel(e.target.value.trim())} />
              <button type="button" className={button} onClick={() => void desktopClient.setChatApprovalChannel(channel || null).then((r) => say(r, channel ? "Approval requests will be posted to that channel." : "Approval requests will no longer be posted to Slack."))}>Save channel</button>
            </div>}
            {!d.canManageChannel && <p>{d.slack.channelId ? "Approval requests are posted to your team's chosen channel." : "A workspace owner or admin chooses the channel where approval requests are posted."}</p>}
          </>}
        </div>
      </Group>
      <Group label="Microsoft Teams">
        <div className="space-y-3 px-4 py-3.5 text-xs text-zinc-400">
          {!d ? <p>Checking Teams…</p> : !d.teams?.configured ? <p>Teams approvals are not switched on for this V19 service yet.</p> : <>
            {d.teams.linked.length ? <p>Your Teams account is linked.</p> : <p>{d.teams.tenantBound ? "Not linked. Create a code, then send it to the V19 bot in Teams." : "Not linked. A workspace owner or admin links first; that sets which Microsoft tenant this workspace accepts."}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={button} onClick={() => void desktopClient.createChatLinkCode("teams").then((r) => { if (r.ok) setTeamsIssued(r.data); say(r, "Code created. It works once, for ten minutes."); })}>Create Teams link code</button>
              {teamsIssued && <code className="select-all text-zinc-200">{teamsIssued.command}</code>}
              {d.teams.linked.length > 0 && <button type="button" className={button} onClick={() => void desktopClient.unlinkChat("teams").then((r) => say(r, "Teams unlinked."))}>Unlink</button>}
            </div>
            <p>{d.teams.channelSet ? "Approval requests are posted to your team's chosen Teams channel." : "To choose the channel, an owner or admin who has linked Teams sends \u201cpost approvals here\u201d to the V19 bot in that channel."}</p>
          </>}
        </div>
      </Group>
      {message && <p role="status" className="text-xs text-zinc-300">{message}</p>}
    </div>
  );
}

function EnterpriseSection() {
  const [list, setList] = useState<Array<{ id: string; name: string; role: string | null; currentWorkspaceLinked: boolean }> | null>(null);
  const [overview, setOverview] = useState<Awaited<ReturnType<typeof desktopClient.enterpriseOverview>> | null>(null);
  const [name, setName] = useState(""), [code, setCode] = useState(""), [adminEmail, setAdminEmail] = useState("");
  const [issued, setIssued] = useState<{ code: string; expiresAt: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [ai, setAi] = useState<EnterpriseAiUsageView | null>(null);
  const [budgetDraft, setBudgetDraft] = useState<Record<string, string>>({});
  const load = useCallback(() => {
    void desktopClient.listEnterprises().then((r) => {
      if (!r.ok) return;
      setList(r.data.enterprises);
      const admin = r.data.enterprises.find((e) => e.role);
      if (admin) { void desktopClient.enterpriseOverview(admin.id).then(setOverview); void desktopClient.enterpriseAiUsage(admin.id).then((u) => setAi(u.ok ? u.data : null)); } else { setOverview(null); setAi(null); }
    });
  }, []);
  useEffect(() => { load(); }, [load]);
  const say = (r: { ok: boolean; error?: string }, done: string) => { setMessage(r.ok ? done : ENTERPRISE_ERRORS[r.error ?? ""] ?? r.error ?? "That did not complete."); if (r.ok) load(); };
  const input = "w-full rounded-md border border-white/10 bg-black/30 px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder:text-zinc-600";
  const button = "rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10 disabled:opacity-50";
  const current = list?.find((e) => e.currentWorkspaceLinked);
  const ov = overview?.ok ? overview.data : null;
  return (
    <div className="mt-8">
      <SectionHeading title="Enterprise" detail="Group several workspaces under one set of enterprise admins, who see a read-only summary of each. Linking needs both sides: an enterprise admin issues a one-time code and the workspace's owner redeems it. The enterprise never gets access to a workspace's records, credentials or actions." />
      <Group label="This workspace">
        <div className="space-y-3 px-4 py-3.5 text-xs text-zinc-400">
          {current ? <p>Part of <span className="text-zinc-200">{current.name}</span>.</p> : <>
            <p>Not part of an enterprise. As this workspace's owner you can start one, or join one with a link code.</p>
            <div className="flex gap-2"><input aria-label="Enterprise name" className={input} placeholder="Example Health" value={name} onChange={(e) => setName(e.target.value)} /><button type="button" className={button} disabled={!name.trim()} onClick={() => void desktopClient.createEnterprise(name.trim()).then((r) => say(r, "Enterprise created."))}>Create</button></div>
            <div className="flex gap-2"><input aria-label="Enterprise link code" className={input} placeholder="ent_…" value={code} onChange={(e) => setCode(e.target.value)} /><button type="button" className={button} disabled={!code.trim()} onClick={() => void desktopClient.redeemEnterpriseLinkCode(code.trim()).then((r) => say(r, "Workspace linked."))}>Join</button></div>
          </>}
          {current && <button type="button" className={button} onClick={() => void desktopClient.unlinkEnterpriseWorkspace(current.id, "current").then((r) => say(r, "This workspace left the enterprise."))}>Leave enterprise (owner)</button>}
        </div>
      </Group>
      {ov && (
        <Group label={`${ov.name} · ${ov.workspaces.length} workspace${ov.workspaces.length === 1 ? "" : "s"} · you are ${ov.role}`}>
          <div className="overflow-x-auto px-4 py-3.5">
            <table className="w-full text-left text-[11px] text-zinc-300">
              <thead className="text-zinc-500"><tr><th className="py-1 pr-3 font-normal">Workspace owner</th><th className="pr-3 font-normal">Members</th><th className="pr-3 font-normal">Sign-in</th><th className="pr-3 font-normal">SCIM</th><th className="pr-3 font-normal">Deploys (30 days)</th><th className="font-normal"></th></tr></thead>
              <tbody>{ov.workspaces.map((w) => (
                <tr key={w.organizationId} className="border-t border-white/5">
                  <td className="py-1.5 pr-3">{w.ownerEmail ?? w.organizationId}</td>
                  <td className="pr-3">{w.members}</td>
                  <td className="pr-3">{w.sso.length ? w.sso.map((p) => `${p.protocol.toUpperCase()} ${p.status}`).join(", ") : "Not set up"}</td>
                  <td className="pr-3">{w.scimActive} active{w.scimDeprovisioned ? `, ${w.scimDeprovisioned} removed` : ""}</td>
                  <td className="pr-3">{w.deployments30d}{w.failedDeployments30d ? ` (${w.failedDeployments30d} failed)` : ""}</td>
                  <td><button type="button" className={button} onClick={() => void desktopClient.unlinkEnterpriseWorkspace(ov.id, w.organizationId).then((r) => say(r, "Workspace removed from the enterprise."))}>Remove</button></td>
                </tr>))}</tbody>
            </table>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className={button} onClick={() => void desktopClient.issueEnterpriseLinkCode(ov.id).then((r) => { if (r.ok) setIssued(r.data); say(r, "Link code created. It is shown only once."); })}>New link code</button>
              {issued && <code className="select-all break-all text-zinc-200">{issued.code}</code>}
              {issued && <span className="text-zinc-500">valid until {new Date(issued.expiresAt).toLocaleDateString()}</span>}
            </div>
            {ai && <EnterpriseAiSpend ai={ai} ownerOf={(org) => ov.workspaces.find((w) => w.organizationId === org)?.ownerEmail ?? org} draft={budgetDraft} setDraft={setBudgetDraft} input={input} button={button}
              onSave={(org, dollars) => {
                const cents = dollars.trim() === "" ? null : Math.round(Number(dollars) * 100);
                if (cents !== null && (!Number.isFinite(cents) || cents < 0)) { setMessage("Enter a budget in dollars, or leave it empty to remove the budget."); return; }
                void desktopClient.setEnterpriseWorkspaceAiBudget(ov.id, org, { expectedRevision: null, budget: cents === null ? null : { monthlyLimitCents: cents, warningThresholdCents: Math.floor(cents * 0.8) || null } })
                  .then((r) => say(r, cents === null ? "Budget removed." : "Budget saved. AI work in that workspace stops at the budget; a warning shows at 80%."));
              }} />}
            {ov.role === "owner" && <div className="mt-3 flex gap-2"><input aria-label="New enterprise admin email" className={input} placeholder="admin@example.com" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} /><button type="button" className={button} disabled={!adminEmail.includes("@")} onClick={() => void desktopClient.addEnterpriseAdmin(ov.id, adminEmail.trim()).then((r) => say(r, "Admin added."))}>Add admin</button></div>}
          </div>
        </Group>
      )}
      {message && <p role="status" className="text-xs text-zinc-300">{message}</p>}
    </div>
  );
}

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** AI spend per workspace against its budget, central budgets and a chargeback CSV, for enterprise admins. */
export function EnterpriseAiSpend({ ai, ownerOf, draft, setDraft, onSave, input, button }: {
  ai: EnterpriseAiUsageView; ownerOf: (org: string) => string; draft: Record<string, string>; setDraft: (d: Record<string, string>) => void;
  onSave: (org: string, dollars: string) => void; input: string; button: string;
}) {
  const [copied, setCopied] = useState(false);
  const csv = () => {
    const cell = (v: unknown) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return ["month,workspace,person,billed_usd,calls,input_tokens,output_tokens", ...ai.lines.map((l) => [ai.month, ownerOf(l.organizationId), l.person, (l.billedCents / 100).toFixed(2), l.calls, l.inputTokens, l.outputTokens].map(cell).join(","))].join("\n") + "\n";
  };
  const statusText = { no_budget: "No budget", ok: "Within budget", warning: "Over 80%", at_limit: "At budget: AI paused" } as const;
  return (
    <section aria-label="AI spend" className="mt-5 border-t border-white/5 pt-4">
      <p className="text-[12px] text-zinc-200">AI spend in {ai.month}: <span className="tabular-nums">{usd(ai.totalBilledCents)}</span></p>
      <p className="mt-1 text-[11px] text-zinc-500">Prepaid credits never expire. Set a monthly budget per workspace: AI work there stops at the budget and a warning shows at 80%. Leave it empty for no budget.</p>
      <table className="mt-2 w-full text-left text-[11px] text-zinc-300">
        <thead className="text-zinc-500"><tr><th className="py-1 pr-3 font-normal">Workspace owner</th><th className="pr-3 font-normal">Spent</th><th className="pr-3 font-normal">Budget</th><th className="pr-3 font-normal">Status</th><th className="font-normal">Monthly budget (USD)</th></tr></thead>
        <tbody>{ai.workspaces.map((w) => (
          <tr key={w.organizationId} className="border-t border-white/5">
            <td className="py-1.5 pr-3">{ownerOf(w.organizationId)}</td>
            <td className="pr-3 tabular-nums">{usd(w.billedCents)}</td>
            <td className="pr-3 tabular-nums">{w.budgetCents === null ? "None" : `${usd(w.budgetCents)} (${w.percentOfBudget}%)`}</td>
            <td className={`pr-3 ${w.status === "at_limit" ? "text-amber-300" : w.status === "warning" ? "text-amber-200" : ""}`}>{statusText[w.status]}</td>
            <td><div className="flex gap-1.5"><input aria-label={`Monthly AI budget for ${ownerOf(w.organizationId)}`} inputMode="decimal" className={`${input} w-24`} placeholder={w.budgetCents === null ? "none" : (w.budgetCents / 100).toFixed(2)} value={draft[w.organizationId] ?? ""} onChange={(e) => setDraft({ ...draft, [w.organizationId]: e.target.value })} /><button type="button" className={button} onClick={() => onSave(w.organizationId, draft[w.organizationId] ?? "")}>Save</button></div></td>
          </tr>))}</tbody>
      </table>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={ai.lines.length === 0} onClick={() => void navigator.clipboard.writeText(csv()).then(() => setCopied(true), () => setCopied(false))}>Copy chargeback CSV</button>
        <span className="text-[11px] text-zinc-500">{copied ? "Copied. Paste it into a spreadsheet." : "Spend by workspace and by person, for finance to bill each team. Scheduled and automated runs show as Automated."}</span>
      </div>
    </section>
  );
}

function RevokeProviderButton({ id, onRevoked }: { id: string; onRevoked: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function revoke() {
    setBusy(true); setError(null);
    try {
      const result = await desktopClient.revokeIdentityProvider(id);
      if (!result.ok) { setError(plainError(result.error)); return; }
      onRevoked();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex items-center gap-2">
      <button data-help-id="settings.workspace.identity-provider-revoke" type="button" onClick={() => void revoke()} disabled={busy} className="rounded-md border border-rose-500/30 bg-rose-500/8 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/[0.14] disabled:opacity-50">
        {busy ? "Revoking…" : "Revoke"}
      </button>
      {error && <span className="text-[11px] text-rose-300">{error}</span>}
    </div>
  );
}

function NewIdentityProviderForm({ onCreated }: { onCreated: () => void }) {
  const [protocol, setProtocol] = useState("oidc");
  const [issuer, setIssuer] = useState("");
  const [metadataDocument, setMetadataDocument] = useState("");
  const [domains, setDomains] = useState("");
  const [claimKey, setClaimKey] = useState("groups");
  const [claimValue, setClaimValue] = useState("");
  const [role, setRole] = useState("admin");
  const [requireMfaClaim, setRequireMfaClaim] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  async function submit() {
    setBusy(true); setError(null); setOk(false);
    try {
      const result = await desktopClient.createIdentityProvider({
        protocol, issuerOrEntityId: issuer, metadataDocument,
        managedDomains: domains.split(",").map((d) => d.trim()).filter(Boolean),
        roleMapping: [{ claimKey, claimValue, role }],
        requireMfaClaim,
      });
      if (!result.ok) { setError(plainError(result.error)); return; }
      setOk(true);
      setIssuer(""); setMetadataDocument(""); setDomains(""); setClaimValue("");
      onCreated();
      setTimeout(() => setOk(false), 1500);
    } finally {
      setBusy(false);
    }
  }

  const canSubmit = issuer && metadataDocument && domains && claimValue;

  return (
    <Group label="Connect an identity provider">
      <div className="px-4 py-3.5 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Protocol</span>
            <select data-help-id="settings.workspace.identity-protocol" value={protocol} onChange={(event) => setProtocol(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              <option value="oidc">OIDC</option>
              <option value="saml">SAML</option>
            </select>
          </label>
          <LabeledInput label="Issuer URL / entity ID" placeholder="https://idp.acme.com" value={issuer} onChange={setIssuer} />
        </div>
        <LabeledTextArea label="Metadata document (OIDC discovery JSON or SAML metadata XML)" value={metadataDocument} onChange={setMetadataDocument} />
        <LabeledInput label="Managed domains (comma-separated)" placeholder="acme.com, acme.io" value={domains} onChange={setDomains} />
        <div className="grid grid-cols-3 gap-3">
          <LabeledInput label="Claim key" placeholder="groups" value={claimKey} onChange={setClaimKey} />
          <LabeledInput label="Claim value" placeholder="axiom-admins" value={claimValue} onChange={setClaimValue} />
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Maps to role</span>
            <select data-help-id="settings.workspace.identity-mapped-role" value={role} onChange={(event) => setRole(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              {["owner", "admin", "operator", "security_reviewer", "finance_viewer", "read_only"].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2 text-xs text-zinc-400">
          <input data-help-id="settings.workspace.identity-require-mfa-pending" type="checkbox" checked={requireMfaClaim} onChange={(event) => setRequireMfaClaim(event.target.checked)} />
          Require MFA claim at sign-in (fails closed if absent, once live)
        </label>
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.identity-provider-save-pending" type="button" onClick={() => void submit()} disabled={busy || !canSubmit} className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50">
            {busy ? "Saving…" : "Save (pending)"}
          </button>
          {ok && <span className="text-[12px] text-emerald-300">Saved — pending</span>}
        </div>
        {error && <p role="alert" className="text-[12px] text-rose-300">{error}</p>}
      </div>
    </Group>
  );
}

function ScimPreviewPanel() {
  const [employeesJson, setEmployeesJson] = useState('[\n  { "id": "e1", "email": "a@acme.com", "status": "active", "desiredRoles": ["admin"] }\n]');
  const [grantsJson, setGrantsJson] = useState("[]");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<{ actions: Array<{ kind: string; userId: string; role: string; reason: string }>; joinersCount: number; moversCount: number; leaversCount: number } | null>(null);

  async function preview() {
    setBusy(true); setError(null); setPlan(null);
    try {
      let employees: unknown; let currentGrants: unknown;
      try {
        employees = JSON.parse(employeesJson);
        currentGrants = JSON.parse(grantsJson);
      } catch {
        setError("Both fields must be valid JSON.");
        return;
      }
      const result = await desktopClient.previewScimLifecycle({ employees, currentGrants });
      if (!result.ok) { setError(plainError(result.error)); return; }
      setPlan(result.data);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group label="SCIM lifecycle preview (stage only — nothing executes)">
      <div className="px-4 py-3.5 space-y-3">
        <LabeledTextArea label="Directory employees (JSON)" value={employeesJson} onChange={setEmployeesJson} />
        <LabeledTextArea label="Current grants (JSON)" value={grantsJson} onChange={setGrantsJson} />
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.scim-compute-preview" type="button" onClick={() => void preview()} disabled={busy} className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50">
            {busy ? "Computing…" : "Compute plan"}
          </button>
        </div>
        {error && <p role="alert" className="text-[12px] text-rose-300">{error}</p>}
        {plan && (
          <div className="rounded-lg border border-white/10 bg-black/25 p-3">
            <p className="mb-2 text-[11px] text-zinc-500">{plan.joinersCount} joiner(s) · {plan.moversCount} mover(s) · {plan.leaversCount} leaver(s)</p>
            {plan.actions.length === 0 ? (
              <p className="text-[12px] text-zinc-500">No changes staged.</p>
            ) : (
              <ul className="space-y-1">
                {plan.actions.map((a, i) => (
                  <li key={i} className="text-[12px] text-zinc-300">
                    <span className="text-zinc-500">{({ grant_role: "Grant role", revoke_role: "Remove role", swap_role: "Change role", deactivate_user: "Deactivate" } as Record<string, string>)[a.kind] ?? a.kind.replaceAll("_", " ")}</span> — {a.userId}{a.role ? ` (${a.role})` : ""}: <span className="text-zinc-500">{a.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Group>
  );
}

/**
 * Repository registration + branch policy config — the (repository,
 * environment, branch pattern) rule and its requirement flags are real
 * and persisted here, but nothing in the AWS deploy-trigger path
 * enforces them yet (it has no concept of "which branch" today). This
 * is config-only, same posture as the Identity tab's provider
 * connections before a real sign-in path exists.
 */
interface RepositoryListItem { id: string; displayName: string; provider: string; defaultBranch: string }
const REPOSITORIES_CHANGED = "v19:repositories-changed";

function RepositoriesPanel() {
  const [repositories, setRepositories] = useState<RepositoryListItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [provider, setProvider] = useState("github");
  const [remoteOwner, setRemoteOwner] = useState("");
  const [remoteName, setRemoteName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    void desktopClient.listRepositories().then((result) => {
      if (result.ok) { setRepositories(result.data.repositories); setLoadError(null); }
      else setLoadError(plainError(result.error));
    });
  }, []);

  useEffect(() => { load(); }, [load]);

  async function register() {
    setBusy(true); setError(null);
    try {
      const result = await desktopClient.registerRepository({ provider, remoteOwner, remoteName });
      if (!result.ok) { setError(plainError(result.error)); return; }
      setRemoteOwner(""); setRemoteName("");
      load();
      // Other settings (branch policies) list repositories too; tell them to reload.
      window.dispatchEvent(new Event(REPOSITORIES_CHANGED));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group label="Repositories">
      {loadError && <div className="px-4 py-2 text-[12px] text-rose-300">{loadError}</div>}
      {repositories !== null && repositories.length === 0 && <ActionRow title="No repositories registered" detail="Register one below to configure branch policies for it." action={null} />}
      {(repositories ?? []).map((r) => (
        <ActionRow key={r.id} title={r.displayName} detail={`${r.provider} · default branch: ${r.defaultBranch}`} action={null} />
      ))}
      <div className="px-4 py-3.5 space-y-3 border-t border-white/4">
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Provider</span>
            <select data-help-id="settings.workspace.repository-provider" value={provider} onChange={(event) => setProvider(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              <option value="github">GitHub</option>
              <option value="gitlab">GitLab</option>
              <option value="azuredevops">Azure DevOps</option>
              <option value="other">Other</option>
            </select>
          </label>
          <LabeledInput label="Owner / org" placeholder="acme" value={remoteOwner} onChange={setRemoteOwner} />
          <LabeledInput label="Repo name" placeholder="widgets" value={remoteName} onChange={setRemoteName} />
        </div>
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.repository-register" type="button" onClick={() => void register()} disabled={busy || !remoteOwner || !remoteName} className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50">
            {busy ? "Registering…" : "Register repository"}
          </button>
        </div>
        {error && <p role="alert" className="text-[12px] text-rose-300">{error}</p>}
      </div>
    </Group>
  );
}

function BranchPoliciesPanel() {
  const [policies, setPolicies] = useState<Array<{ id: string; repositoryId: string; environmentId: string; branchPattern: string; requirePrLink: boolean; requireReleaseTag: boolean; requireCodeowners: boolean; requireChangeTicket: boolean; requireTestsPassing: boolean; requireSignedCommits?: boolean; requiredCheckNames?: string[]; requirePromotionFromEnvironmentId: string | null }> | null>(null);
  const [repositories, setRepositories] = useState<Array<{ id: string; displayName: string }>>([]);
  const [environments, setEnvironments] = useState<Array<{ id: string; name: string; tier: string }>>([]);
  const [repositoryId, setRepositoryId] = useState("");
  const [environmentId, setEnvironmentId] = useState("");
  const [branchPattern, setBranchPattern] = useState("");
  const [requirePrLink, setRequirePrLink] = useState(true);
  const [requireReleaseTag, setRequireReleaseTag] = useState(false);
  const [requireCodeowners, setRequireCodeowners] = useState(false);
  const [requireChangeTicket, setRequireChangeTicket] = useState(false);
  const [requireTestsPassing, setRequireTestsPassing] = useState(true);
  const [requireSignedCommits, setRequireSignedCommits] = useState(false);
  const [requiredChecksText, setRequiredChecksText] = useState("");
  const [requirePromotionFromEnvironmentId, setRequirePromotionFromEnvironmentId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    void Promise.all([
      desktopClient.listBranchPolicies(),
      desktopClient.listRepositories(),
      desktopClient.listEnvironments(),
    ]).then(([policyResult, repositoryResult, environmentResult]) => {
      if (policyResult.ok) setPolicies(policyResult.data.policies);
      if (repositoryResult.ok) {
        setRepositories(repositoryResult.data.repositories);
        setRepositoryId((current) => current || repositoryResult.data.repositories[0]?.id || "");
      }
      if (environmentResult.ok) {
        setEnvironments(environmentResult.data.environments);
        setEnvironmentId((current) => current || environmentResult.data.environments[0]?.id || "");
      }
    });
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { window.addEventListener(REPOSITORIES_CHANGED, load); return () => window.removeEventListener(REPOSITORIES_CHANGED, load); }, [load]);

  const selectedEnvironment = environments.find((environment) => environment.id === environmentId);
  const isProductionPolicy = selectedEnvironment?.tier === "prod";
  useEffect(() => {
    if (isProductionPolicy) {
      setRequirePrLink(true);
      setRequireTestsPassing(true);
    }
  }, [isProductionPolicy]);

  async function create() {
    setBusy(true); setError(null);
    try {
      const result = await desktopClient.createBranchPolicy({
        repositoryId,
        environmentId,
        branchPattern,
        requirePrLink,
        requireReleaseTag,
        requireCodeowners,
        requireChangeTicket,
        requireTestsPassing,
        requireSignedCommits,
        requiredCheckNames: requiredChecksText.split(",").map((n) => n.trim()).filter(Boolean),
        ...(requirePromotionFromEnvironmentId ? { requirePromotionFromEnvironmentId } : {}),
      });
      if (!result.ok) { setError(humanError(result.error, "The branch policy couldn't be saved.")); return; }
      setBranchPattern("");
      load();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true); setError(null);
    try {
      const result = await desktopClient.removeBranchPolicy(id);
      if (!result.ok) { setError(humanError(result.error, "The branch policy couldn't be removed.")); return; }
      load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group label="Branch policies (enforced before deploy)">
      {policies !== null && policies.length === 0 && <ActionRow title="No branch policies configured" detail="Define which branch patterns need a PR link, release tag, etc. before deploying to an environment." action={null} />}
      {(policies ?? []).map((p) => (
        <ActionRow key={p.id}
          title={`${p.branchPattern} → ${environments.find((e) => e.id === p.environmentId)?.name ?? "unknown environment"} · ${repositories.find((r) => r.id === p.repositoryId)?.displayName ?? "unknown repository"}`}
          detail={[p.requirePrLink && "merged PR", p.requireTestsPassing && (p.requiredCheckNames?.length ? `checks passing: ${p.requiredCheckNames.join(", ")}` : "tests passing"), p.requireSignedCommits && "signed commits", p.requireReleaseTag && "release tag", p.requireCodeowners && "codeowners", p.requireChangeTicket && "change ticket", p.requirePromotionFromEnvironmentId && `promotion from ${environments.find((e) => e.id === p.requirePromotionFromEnvironmentId)?.name ?? "an earlier environment"}`].filter(Boolean).join(", ") || "no requirements set"}
          action={<button data-help-id="settings.workspace.branch-policy-remove" type="button" disabled={busy} onClick={() => void remove(p.id)} className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/6 disabled:opacity-50">Remove</button>} />
      ))}
      <div className="px-4 py-3.5 space-y-3 border-t border-white/4">
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Repository</span>
            <select data-help-id="settings.workspace.branch-policy-repository" value={repositoryId} onChange={(event) => setRepositoryId(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              {repositories.length === 0 && <option value="">Register a repository first</option>}
              {repositories.map((repository) => <option key={repository.id} value={repository.id}>{repository.displayName}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Environment</span>
            <select data-help-id="settings.workspace.branch-policy-environment" value={environmentId} onChange={(event) => { setEnvironmentId(event.target.value); setRequirePromotionFromEnvironmentId(""); }} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              {environments.length === 0 && <option value="">Create an environment first</option>}
              {environments.map((environment) => <option key={environment.id} value={environment.id}>{environment.name} · {environment.tier}</option>)}
            </select>
          </label>
          <LabeledInput label="Branch pattern" placeholder="release/*" value={branchPattern} onChange={setBranchPattern} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          {[
            { label: "Require a linked, merged pull request", checked: requirePrLink, set: setRequirePrLink, locked: isProductionPolicy },
            { label: "Require repository tests to pass", checked: requireTestsPassing, set: setRequireTestsPassing, locked: isProductionPolicy },
            { label: "Require a signed commit (verified by GitHub)", checked: requireSignedCommits, set: setRequireSignedCommits },
            { label: "Require a release tag", checked: requireReleaseTag, set: setRequireReleaseTag },
            { label: "Require CODEOWNERS enforcement and approval", checked: requireCodeowners, set: setRequireCodeowners },
            { label: "Require a CHG, INC, or REQ ticket in the PR", checked: requireChangeTicket, set: setRequireChangeTicket },
          ].map((item) => (
            <label key={item.label} className="flex items-center gap-2 text-xs text-zinc-400">
              <input data-help-id="settings.workspace.branch-policy-requirement" type="checkbox" checked={item.checked} disabled={item.locked} onChange={(event) => item.set(event.target.checked)} />
              {item.label}
            </label>
          ))}
        </div>
        {requireTestsPassing && (
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Checks that count as tests (comma separated, exactly as GitHub shows them; empty = every check on the commit)</span>
            <input data-help-id="settings.workspace.branch-policy-required-checks" value={requiredChecksText} onChange={(event) => setRequiredChecksText(event.target.value)} placeholder="unit-tests, Secret and dependency scans" spellCheck={false} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25" />
          </label>
        )}
        <label className="block">
          <span className="mb-1 block text-[11px] text-zinc-500">Promote only after a successful deploy in</span>
          <select data-help-id="settings.workspace.branch-policy-prior-environment" value={requirePromotionFromEnvironmentId} onChange={(event) => setRequirePromotionFromEnvironmentId(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
            <option value="">No prior environment required</option>
            {environments.filter((candidate) => candidate.id !== environmentId).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name} · {candidate.tier}</option>)}
          </select>
          {isProductionPolicy && productionPolicyGaps(requirePromotionFromEnvironmentId, requirePrLink, requireTestsPassing) && <span className="mt-1 block text-[11px] text-amber-300">{productionPolicyGaps(requirePromotionFromEnvironmentId, requirePrLink, requireTestsPassing)}</span>}
        </label>
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.branch-policy-create" type="button" onClick={() => void create()} disabled={busy || !repositoryId || !environmentId || !branchPattern || (isProductionPolicy && !requirePromotionFromEnvironmentId)} className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/4 px-3 py-2 text-xs text-zinc-200 hover:bg-white/8 disabled:opacity-50">
            {busy ? "Saving…" : "Add policy"}
          </button>
        </div>
        {error && <p role="alert" className="text-[12px] text-rose-300">{error}</p>}
      </div>
    </Group>
  );
}

function LabeledInput({ label, placeholder, value, onChange, disabled = false }: { label: string; placeholder?: string; value: string; onChange: (value: string) => void; disabled?: boolean }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] text-zinc-500">{label}</span>
      <input data-help-id="settings.workspace.labeled-text-field"
        disabled={disabled}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25"
      />
    </label>
  );
}

function LabeledTextArea({ label, value, onChange, disabled = false }: { label: string; value: string; onChange: (value: string) => void; disabled?: boolean }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] text-zinc-500">{label}</span>
      <textarea data-help-id="settings.workspace.labeled-multiline-field"
        disabled={disabled}
        value={value}
        rows={4}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25 font-mono"
      />
    </label>
  );
}

function WorktreesSection({ onOpenRepository }: {onOpenRepository?: () => void}) {
  return <div>
    <SectionHeading title="Worktrees" detail="Isolate tasks in separate local checkouts and branches without changing the original working tree." />
    <Notice title="Managed in GitHub repositories" detail="Open a repository and expand Workspaces to create or switch checkouts. New checkouts start at the selected checkout’s committed HEAD; uncommitted edits stay in their original checkout. Removing a checkout preserves its branch and commits and refuses changed, untracked, ignored or locked state." />
    <Group label="Local limits"><InfoRow label="Maximum checkouts per repository" value="25" /><InfoRow label="Combined file bytes per repository" value="50 GB" /></Group>
    {onOpenRepository && <button data-help-id="settings.workspace.repository-workspaces-open" type="button" onClick={onOpenRepository} className="btn-secondary">Open repository workspaces</button>}
  </div>;
}

function IntegrationsSection({ identity }: { identity: VerifiedDesktopIdentity }) {
  const validationRecovery=useSyncExternalStore(desktopClient.subscribeIntegrationValidationRecovery??(()=>()=>{}),desktopClient.integrationValidationRecoverySnapshot??(()=>''),()=> '');
  const [integrationStatus, setIntegrationStatus] = useState<{
    configuration?: Record<"github" | "slack" | "teams" | "linear", boolean>;
    cloud: Array<{ provider: "aws" | "azure" | "gcp"; status: string; lastTransitionAt: string | null }>;
    github: { status: string; repositorySelection: string };
    collaboration: Array<{ provider: "slack" | "teams" | "linear"; status: string; lastValidatedAt: string | null }>;
  } | null>(null);
  const [health, setHealth] = useState<{
    status: "healthy" | "degraded" | "preview" | "blocked" | "disabled" | "unknown";
    sourceMode: string;
    summary: { total: number; healthy: number; degraded: number; preview: number; blocked: number; disabled: number };
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [validatingGitHub, setValidatingGitHub] = useState(false);
  const [githubValidationNote, setGithubValidationNote] = useState<string | null>(null);
  const [validatingSlack, setValidatingSlack] = useState(false);
  const [slackValidationNote, setSlackValidationNote] = useState<string | null>(null);
  const [validatingTeams, setValidatingTeams] = useState(false);
  const [teamsValidationNote, setTeamsValidationNote] = useState<string | null>(null);
  const [validatingLinear, setValidatingLinear] = useState(false);
  const [linearValidationNote, setLinearValidationNote] = useState<string | null>(null);
  const [connectingProvider, setConnectingProvider] = useState<"github" | "slack" | "teams" | "linear" | null>(null);
  const [connectionNote, setConnectionNote] = useState<string | null>(null);

  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  const integrationMounted = useRef(true);
  const integrationGeneration = useRef(0);
  const integrationActionEpoch = useRef(0);
  const verifiedIntegrationContext = useRef<object | null>(null);
  const loadCloudConnections = useCallback(async () => {
    const generation = ++integrationGeneration.current;
    const context = desktopClient.config;
    const owned = () => integrationMounted.current && generation === integrationGeneration.current && context === desktopClient.config;
    setRefreshing(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_resolve, reject) => {timer = setTimeout(() => reject(new Error("connection_status_timeout")), 15000);});
      const [result, healthResult] = await Promise.race([Promise.allSettled([
        desktopClient.integrationStatus(), desktopClient.integrationHealth(),
      ] as const), deadline]);
      if (!owned()) return;
      const statusAvailable = result.status === "fulfilled" && result.value.ok;
      const healthAvailable = healthResult.status === "fulfilled" && healthResult.value.ok;
      verifiedIntegrationContext.current = statusAvailable ? context : null;
      setIntegrationStatus(result.status === "fulfilled" && result.value.ok ? result.value.data : null);
      setHealth(healthResult.status === "fulfilled" && healthResult.value.ok ? healthResult.value.data : null);
      setRefreshNote(!statusAvailable ? "Connection status could not be verified. Try refreshing."
        : !healthAvailable ? "Connection diagnostics could not be verified. Try refreshing." : null);
    } catch {
      if (owned()) {verifiedIntegrationContext.current = null; setIntegrationStatus(null); setHealth(null); setRefreshNote("Connection status could not be verified. Try refreshing.");}
    } finally {
      clearTimeout(timer);
      if (integrationMounted.current && generation === integrationGeneration.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    integrationMounted.current = true;
    const initialLoad = window.setTimeout(() => { void loadCloudConnections(); }, 0);
    const unsubscribe = desktopClient.subscribeContext(() => {
      integrationActionEpoch.current++; verifiedIntegrationContext.current = null;
      setIntegrationStatus(null); setHealth(null); setRefreshNote(null); setConnectionNote(null);
      setGithubValidationNote(null); setSlackValidationNote(null); setTeamsValidationNote(null); setLinearValidationNote(null);
      setValidatingGitHub(false); setValidatingSlack(false); setValidatingTeams(false); setValidatingLinear(false); setConnectingProvider(null);
      void loadCloudConnections();
    });
    window.addEventListener("focus", loadCloudConnections);
    return () => {
      integrationMounted.current = false; integrationGeneration.current++; integrationActionEpoch.current++; verifiedIntegrationContext.current = null;
      window.clearTimeout(initialLoad); unsubscribe();
      window.removeEventListener("focus", loadCloudConnections);
    };
  }, [loadCloudConnections]);

  const cloudConnections = integrationStatus?.cloud ?? null;
  const github = integrationStatus?.github ?? null;
  const collaboration = integrationStatus?.collaboration ?? null;
  const connectedCloudCount = cloudConnections?.filter(connection => connection.status === "connected").length ?? 0;
  const readOnlyCloudCount = cloudConnections?.filter(connection => connection.status === "read_only_connected").length ?? 0;
  const cloudState = cloudConnections
    ? [connectedCloudCount ? `${connectedCloudCount} verified` : "", readOnlyCloudCount ? `${readOnlyCloudCount} read-only connected` : ""].filter(Boolean).join(" · ") || (cloudConnections.some(connection => connection.status === "unavailable") ? "Status unavailable" : "Not connected")
    : "Checking status";
  const cloudDetail = cloudConnections
    ? cloudConnections.map((connection) => `${connection.provider.toUpperCase()} ${connection.status.replaceAll("_", " ")}`).join(" · ")
    : "Loading the service-verified state for AWS, Azure, and Google Cloud.";
  const githubState = github
    ? github.status === "validated_read_only" ? "Validated read-only" : github.status === "installation_recorded" ? "Consent recorded" : github.status === "validation_overdue" ? "Validation overdue" : github.status.replaceAll("_", " ")
    : "Checking status";
  const githubDetail = github
    ? github.status === "validated_read_only"
      ? `GitHub App access was verified with a scoped, read-only request. ${github.repositorySelection === "all" ? "All-repository" : "Selected-repository"} scope remains managed by GitHub.`
      : github.status === "installation_recorded"
      ? `GitHub App consent and ${github.repositorySelection === "all" ? "all-repository" : "selected-repository"} scope were recorded. Live read-only access is not shown as verified until service validation succeeds.`
      : github.status === "validation_overdue"
      ? `GitHub App access was validated previously, but that verification is more than 24 hours old. Run the harmless read-only validation again before relying on it for release evidence.`
      : github.status === "unavailable"
      ? "The saved GitHub App status could not be verified. Refresh to check the workspace connection."
      : "No active GitHub App installation is recorded for this workspace. Connect in the browser to choose repository scope."
    : "Loading the service-verified GitHub App state.";
  function connectionActionOwnership() {
    const context = desktopClient.config, epoch = integrationActionEpoch.current;
    return () => integrationMounted.current && epoch === integrationActionEpoch.current
      && context === desktopClient.config;
  }
  async function validateConnection(check: () => Promise<{ok: boolean;outcomeUnconfirmed?:boolean}>, setBusy: (value: boolean) => void,
    setNote: (value: string | null) => void, success: string, failure: string, collaborationProvider?:"slack"|"teams") {
    const owned = connectionActionOwnership(); if (!owned() || verifiedIntegrationContext.current !== desktopClient.config || collaborationProvider&&validationRecovery.split(',').includes(collaborationProvider)) return;
    setBusy(true); setNote(null);
    try {
      const result = await check(); if (!owned()) return;
      if(!result.ok&&result.outcomeUnconfirmed&&collaborationProvider){desktopClient.recordIntegrationValidationUnknown?.(collaborationProvider);setNote('Validation outcome is unconfirmed. Reload status and review consent before further validation.');return}
      setNote(result.ok ? success : failure);
      if (result.ok) await loadCloudConnections();
    } catch {if (owned()) {if(collaborationProvider){desktopClient.recordIntegrationValidationUnknown?.(collaborationProvider);setNote('Validation outcome is unconfirmed. Reload status and review consent before further validation.')}else setNote(failure);}}
    finally {if (integrationMounted.current && owned()) setBusy(false);}
  }
  const validateGitHub = () => validateConnection(() => desktopClient.validateGitHubReadOnly(), setValidatingGitHub, setGithubValidationNote,
    "GitHub read-only access is verified for this workspace.", "GitHub could not complete a read-only validation. Review the App installation and try again.");
  const validateSlack = () => validateConnection(() => desktopClient.validateSlackConnection(), setValidatingSlack, setSlackValidationNote,
    "Slack access is verified for this workspace.", "Slack could not complete a read-only validation. Reload status and review the consent record.", "slack");
  const validateTeams = () => validateConnection(() => desktopClient.validateTeamsConnection(), setValidatingTeams, setTeamsValidationNote,
    "Microsoft identity is verified for this workspace. Teams message permissions remain separately controlled.", "Microsoft could not complete an identity validation. Reload status and review the consent record.", "teams");
  const validateLinear = () => validateConnection(() => desktopClient.validateLinearConnection(), setValidatingLinear, setLinearValidationNote,
    "Linear app identity is verified for this workspace.", "Linear could not complete a read-only identity validation. Review consent and try again.");

  const slackCanValidate = collaboration?.some((connection) => connection.provider === "slack" && (connection.status === "awaiting_validation" || connection.status === "needs_attention")) ?? false;
  const teamsCanValidate = collaboration?.some((connection) => connection.provider === "teams" && (connection.status === "awaiting_validation" || connection.status === "needs_attention")) ?? false;
  const linearCanValidate = collaboration?.some((connection) => connection.provider === "linear" && (connection.status === "awaiting_validation" || connection.status === "needs_attention")) ?? false;

  async function connectProvider(provider: "github" | "slack" | "teams" | "linear") {
    const owned = connectionActionOwnership(); if (!owned() || verifiedIntegrationContext.current !== desktopClient.config) return;
    setConnectingProvider(provider);
    setConnectionNote(null);
    try {
      const result = await desktopClient.startIntegrationConnection(provider);
      if (!owned()) return;
      if (!result.ok) throw new Error(result.error);
      const destination = new URL(result.data.consentUrl);
      const allowedHosts: Record<typeof provider, readonly string[]> = {
        github: ["github.com"], slack: ["slack.com"], teams: ["login.microsoftonline.com"], linear: ["linear.app"],
      };
      if (destination.protocol !== "https:" || destination.username || destination.password || (destination.port && destination.port !== "443") || !allowedHosts[provider].includes(destination.hostname)) throw new Error("untrusted_consent_destination");
      await open(destination.toString());
      if (owned()) setConnectionNote("Secure consent opened in your browser. Return here after approval; status refreshes when this window regains focus.");
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "";
      const message = code === "governance_enrolled_connection_increase"
        ? humanError(code, "")
        : /_not_configured$/.test(code)
          ? "This integration isn't set up on the V19 service yet, so it can't be connected. Contact support."
          : "The secure connection could not be started. Try again in a moment.";
      if (owned()) setConnectionNote(message);
    } finally {
      if (owned()) setConnectingProvider(null);
    }
  }

  const providerStatus = (provider: "slack" | "teams" | "linear") => collaboration?.find((item) => item.provider === provider)?.status ?? "not_connected";
  const providerAction = (provider: "github" | "slack" | "teams" | "linear", status: string, canValidate: boolean, validating: boolean, validate: () => Promise<void>) => {
    if (!integrationStatus || status === "unavailable") return <button data-help-id="settings.workspace.connection-status-unavailable" type="button" disabled className="rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-500">{refreshing ? "Checking…" : "Status unavailable"}</button>;
    if (integrationStatus.configuration?.[provider] === false) return <div className="shrink-0 text-right"><button data-help-id="settings.workspace.connection-configuration-unavailable" type="button" disabled aria-label={`Connect ${provider}`} title="The service connection is not configured." className="rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-500">Connect</button><p className="mt-1 text-[10px] text-zinc-500">Service connection unavailable</p></div>;
    if(validationRecovery.split(',').includes(provider))return <div className="flex flex-wrap gap-2"><button data-help-id="settings.workspace.connection-status-reload" type="button" disabled={refreshing} className="btn-secondary" aria-label={`Reload ${provider==='teams'?'Teams':'Slack'} status`} onClick={()=>void loadCloudConnections()}>Reload status</button><WebButton href="/account/integrations" label="Review consent" /></div>;
    if (canValidate) return <button data-help-id="settings.workspace.connection-validate" type="button" disabled={validating} onClick={() => void validate()} className="rounded-lg bg-white px-3 py-2 text-xs font-semibold text-black hover:bg-zinc-100 disabled:opacity-50">{validating ? "Checking access…" : status === "validation_overdue" ? "Revalidate now" : "Finish connection"}</button>;
    if (status === "active" || status === "validated_read_only") return <WebButton href="/account/integrations" label="Manage" />;
    return <button data-help-id="settings.workspace.connection-consent-open" type="button" disabled={connectingProvider !== null} onClick={() => void connectProvider(provider)} className="rounded-lg bg-white px-3 py-2 text-xs font-semibold text-black hover:bg-zinc-100 disabled:opacity-50">{connectingProvider === provider ? "Opening…" : "Connect ↗"}</button>;
  };

  return <div>
    <SectionHeading title="Integration Center" detail="Connect the systems that already run your releases. Every connection is tenant-scoped, least-privilege, and shown as connected only after server-side validation." />
    <p className="mb-4 text-xs leading-5 text-zinc-500">Review access in your browser, then return here for verified status. Cloud connections are read-only; deployment access stays separately governed.</p>
    <div className="space-y-3">
      <IntegrationRow name="GitHub" group="Source control" detail={githubDetail} state={githubState} tone={github?.status === "validation_overdue" ? "attention" : undefined} action={providerAction("github", github?.status ?? "not_connected", github?.status === "installation_recorded" || github?.status === "validation_overdue", validatingGitHub, validateGitHub)} />
      <IntegrationRow name="Slack" group="Collaboration" detail="Release notifications with channels:read and chat:write. Consent is not active access until V19 validates the token server-side." state={formatConnectorState(providerStatus("slack"))} action={providerAction("slack", providerStatus("slack"), slackCanValidate, validatingSlack, validateSlack)} />
      <IntegrationRow name="Microsoft Teams" group="Collaboration" detail="Verifies Microsoft workspace identity with PKCE. Message permissions remain separately gated." state={formatConnectorState(providerStatus("teams"))} action={providerAction("teams", providerStatus("teams"), teamsCanValidate, validatingTeams, validateTeams)} />
      <OutlookIntegrationCard />
      <SignalProviderConnections />
      <IntegrationRow name="Linear" group="Work management" detail="Governed issue delegation with read and issues:create scopes, short-lived tokens, and automatic refresh rotation." state={formatConnectorState(providerStatus("linear"))} action={providerAction("linear", providerStatus("linear"), linearCanValidate, validatingLinear, validateLinear)} />
      {INTEGRATION_CENTER_ITEMS.map((item) => (
        <IntegrationRow
          key={item.name}
          name={item.name}
          group={item.group}
          detail={item.name === "AWS, Azure & Google Cloud" ? `${item.detail} Current workspace state: ${cloudDetail}` : item.detail}
          state={item.name === "AWS, Azure & Google Cloud" ? cloudState : item.state}
        />
      ))}
    </div>
    <div className="mt-4 grid gap-3"><AwsGuidedConnection identity={identity} /><AzureGuidedConnection identity={identity} /><GcpGuidedConnection identity={identity} /></div>
    <Disclosure className="mt-4 rounded-lg border border-white/10 bg-white/1.5 p-4" buttonClassName="text-sm font-medium text-zinc-200" label={<>Advanced cloud account connections <span className="ml-2 text-xs font-normal text-zinc-500">AWS and Azure · read-only</span></>}>
      <div className="mt-4"><AwsReadOnlyEnrollment identity={identity} /><AzureReadOnlyEnrollment identity={identity} /></div>
    </Disclosure>
    {refreshNote && <p role="status" className="mt-3 text-xs text-zinc-400">{refreshNote}</p>}
    {connectionNote && <p role="status" className="mt-3 text-xs text-zinc-400">{connectionNote}</p>}
    <p className="mt-4 text-xs leading-5 text-zinc-500">Approve only the workspace and access you intend to connect. Consent alone does not mark a connection verified.</p>
    <Disclosure className="mt-3 rounded-xl border border-white/[0.07] bg-white/2.5 p-4" buttonClassName="text-sm text-zinc-200" label="Connection diagnostics">
      <p className="mt-1 text-xs leading-5 text-zinc-500">
        {health
          ? `${health.status.replaceAll("_", " ")} · ${health.summary.healthy} healthy · ${health.summary.degraded} needs attention · ${health.summary.preview} not yet live.`
          : "Checking the read-only health of connected-system foundations."}
      </p>
      <p className="mt-2 text-[11px] text-zinc-400">This is integration health only. Production release observation remains unavailable until an observability connection is verified.</p>
    </Disclosure>
    <div className="mt-5 flex flex-wrap items-center gap-3">
      <WebButton href="/account/integrations" label="Manage connections" />
      <button data-help-id="settings.workspace.connections-refresh" type="button" onClick={() => void loadCloudConnections()} disabled={refreshing} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 hover:bg-white/6 disabled:opacity-50">
        {refreshing ? "Checking…" : "Refresh verified status"}
      </button>
    </div>
    {githubValidationNote && <p className="mt-3 text-xs text-zinc-400">{githubValidationNote}</p>}
    {slackValidationNote && <p className="mt-3 text-xs text-zinc-400">{slackValidationNote}</p>}
    {teamsValidationNote && <p className="mt-3 text-xs text-zinc-400">{teamsValidationNote}</p>}
    {linearValidationNote && <p className="mt-3 text-xs text-zinc-400">{linearValidationNote}</p>}
  </div>;
}

type PreferenceSectionProps = { prefs: DesktopPreferences | null; preferencesLocked: boolean; onSave: (prefs: DesktopPreferences) => Promise<void> };
type Option = { value: string; label: string };

function SectionHeading({ title, detail }: { title: string; detail: string }) { return <div className="settings-section-heading mb-6"><h2 className="text-lg font-semibold tracking-tight text-white">{title}</h2><p className="mt-1.5 max-w-2xl text-sm leading-6 text-zinc-500">{detail}</p></div>; }
function Group({ label, children }: { label: string; children: ReactNode }) { return <section className="mb-6"><p className="mb-2 text-xs text-zinc-500">{label}</p><div className="overflow-hidden rounded-lg border border-white/5 bg-white/1.5">{children}</div></section>; }
/** Latest published desktop release versus this install. Read-only: it never downloads or installs anything. */
function LatestReleaseRow({ installedVersion }: { installedVersion: string | null | undefined }) {
  const [tag, setTag] = useState<string | null | undefined>();
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.releaseManifest()).then(result => { if (live) setTag(result.ok && typeof result.data?.tag === "string" ? result.data.tag : null); }).catch(() => { if (live) setTag(null); });
    return () => { live = false; };
  }, []);
  const state = desktopUpdateState(installedVersion, tag);
  const value = tag === undefined || installedVersion === undefined ? "Checking release…"
    : state.kind === "current" ? `${state.latest} · up to date`
    : state.kind === "available" ? `${state.latest} available`
    : state.kind === "ahead" ? `${state.latest} · this build is newer`
    : "Unavailable";
  return <div className="flex items-start justify-between gap-8 border-b border-white/4.5 px-4 py-3.5 last:border-b-0" data-update={state.kind}>
    <span className="text-sm text-zinc-400">Latest published</span>
    <span className="inline-flex items-center gap-2 text-right font-mono text-xs text-zinc-200">
      {state.kind === "current" && <StatusIconChip tone="green" shape="success" size={11}/>}
      {state.kind === "available" && <StatusIconChip tone="blue" shape="waiting" size={11}/>}
      {value}
    </span>
  </div>;
}

function InfoRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) { return <div className="flex items-start justify-between gap-8 border-b border-white/4.5 px-4 py-3.5 last:border-b-0"><span className="text-sm text-zinc-400">{label}</span><span className={`max-w-[65%] break-all text-right text-sm text-zinc-200 ${mono ? "font-mono text-xs" : ""}`}>{value}</span></div>; }
function ActionRow({ title, detail, action }: { title: string; detail: string; action: ReactNode }) { return <div className="flex items-center gap-4 border-b border-white/4.5 px-4 py-3.5 last:border-b-0"><div className="min-w-0 flex-1"><p className="text-sm text-zinc-200">{title}</p><p className="mt-1 text-xs leading-5 text-zinc-500">{detail}</p></div>{action}</div>; }
function ToggleRow({ title, detail, enabled, disabled, onToggle, action }: { title: string; detail: string; enabled: boolean; disabled: boolean; onToggle: () => void; action?: ReactNode }) { return <ActionRow title={title} detail={detail} action={<div className="flex items-center gap-3">{action}<button data-help-id="settings.workspace.preference-toggle" type="button" role="switch" aria-checked={enabled} aria-label={title} disabled={disabled} onClick={onToggle} className={`relative h-6 w-11 shrink-0 rounded-full transition ${enabled ? "bg-emerald-600" : "bg-zinc-700"} disabled:opacity-50`}><span className={`absolute left-1 top-1 h-4 w-4 rounded-full bg-white transition-transform ${enabled ? "translate-x-5" : "translate-x-0"}`} /></button></div>} />; }
function SelectRow({ title, detail, value, disabled, options, onChange }: { title: string; detail: string; value: string; disabled: boolean; options: Option[]; onChange: (value: string) => void }) { return <ActionRow title={title} detail={detail} action={<select data-help-id="settings.workspace.preference-select" aria-label={title} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="rounded-lg border border-white/10 bg-axiom-surface px-3 py-2 text-xs text-zinc-200 outline-hidden disabled:opacity-50">{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>} />; }
function LockedRow({ title, detail }: { title: string; detail: string }) { return <ActionRow title={title} detail={detail} action={<span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-300"><LockKeyhole className="h-3 w-3" />Always on</span>} />; }
function Notice({ title, detail }: { title: string; detail: string }) { return <div className="mb-6 rounded-lg border border-white/15 bg-white/4 p-4"><p className="text-sm font-medium text-zinc-100">{title}</p><p className="mt-2 text-xs leading-5 text-zinc-400">{detail}</p></div>; }
function SummaryCard({ label, value, detail }: { label: string; value: string; detail: string }) { return <div className="rounded-lg border border-white/5 bg-white/1.5 p-4"><p className="text-xs text-zinc-500">{label}</p><p className="mt-2 text-2xl font-semibold capitalize">{value}</p><p className="mt-2 text-sm text-zinc-500">{detail}</p></div>; }
function formatConnectorState(state: string) { return state.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()); }
function IntegrationRow({ name, group, detail, state, action, tone }: { name: string; group: string; detail: string; state: string; action?: ReactNode; tone?: "attention" }) {
  const connected = isVerifiedIntegrationStatus(state);
  const stateClass = tone === "attention"
    ? "border-amber-500/25 bg-amber-500/10 text-amber-200"
    : connected ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-200" : "border-white/20 bg-white/10 text-zinc-200";
  const provider = ({GitHub:"github",Slack:"slack","Microsoft Teams":"teams",Linear:"linear"} as Record<string,CatalogProvider>)[name];
  const cloudGroup=name==="AWS, Azure & Google Cloud";
  return <div className="flex flex-wrap items-center gap-3 rounded-lg border border-white/5 bg-white/1.5 px-4 py-3"><span className={`flex h-8 shrink-0 items-center justify-center rounded-lg border border-white/5 bg-black/20 text-zinc-300 ${cloudGroup?"px-2":"w-8"}`}>{cloudGroup?<ProviderLogoGroup providers={["aws","azure","gcp"]}/>:provider?<ProviderLogo provider={provider}/>:<Link2 className="h-4 w-4" />}</span><div className="min-w-[140px] flex-1"><p className="text-[10px] uppercase tracking-[0.14em] text-zinc-400">{group}</p><p className="mt-0.5 text-sm text-zinc-200">{name}</p><p className="mt-1 text-xs leading-5 text-zinc-500">{detail}</p></div><div className="flex flex-wrap items-center gap-2"><span className={`rounded-full border px-2 py-1 text-[10px] ${stateClass}`}>{state}</span>{action}</div></div>;
}
function WebButton({ href, label, standalone = false }: { href: string; label: string; standalone?: boolean }) { return <button data-help-id="settings.workspace.browser-handoff" type="button" onClick={() => void open(`${WEB_BASE}${href}`)} className={`${standalone ? "mt-1" : ""} inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 hover:bg-white/6`}>{label}<ChevronRight className="h-3.5 w-3.5" /></button>; }

export function BlockingChecksNote({ checks, commit, bypass }: { checks: Array<{ key: string; name: string; kind: string; stage: string; enforced: boolean }> | "unavailable" | null; commit: string | null; bypass: boolean }) {
  if (checks === null) return null;
  if (checks === "unavailable") return <p className="mt-3 text-[11px] text-amber-300">Deployment checks could not be read. Dispatch is refused until they can be checked.</p>;
  if (checks.length === 0) return null;
  const stageName = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return (
    <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] p-3 text-[12px] text-zinc-300" aria-label="Blocking deployment checks">
      <p>{bypass ? "The emergency bypass skips these blocking checks; the bypass is audited." : <>Before dispatch, these blocking checks must have passed {commit ? <>for <span className="font-mono">{commit.slice(0, 12)}</span></> : "for the source commit"} within the last 72 hours:</>}</p>
      <ul className="mt-2 space-y-1">{checks.map((c) => <li key={c.key}><span className="text-zinc-100">{c.name}</span> <span className="text-zinc-500">· {stageName(c.stage)} · {c.kind.replaceAll("_", " ")}{c.enforced ? "" : " · not enforced yet"}</span></li>)}</ul>
    </div>);
}

/** Advisory: what this image deploy changes in the software bill of materials. Never changes readiness. */
export function SbomChangeNote({ change }: { change: SbomChange }) {
  if (change.status !== "ready") {
    const text = change.status === "first_release" ? "Components: this is the first image release here, so there is nothing to compare." : change.status === "not_reported" ? "Components: CI didn't send a bill of materials for one of the builds, so changes can't be shown." : "Components couldn't be compared right now.";
    return <p className="mt-2 text-[12px] text-zinc-400">{text}</p>;
  }
  const label = (c: { name: string; ecosystem: string | null }) => `${c.ecosystem ? `${c.ecosystem}/` : ""}${c.name}`;
  return (
    <details className="mt-2 rounded-lg border border-white/8 px-3 py-2 text-[12px] text-zinc-300">
      <summary className="cursor-pointer">Components vs running release: {change.added} added, {change.removed} removed, {change.changed} changed, {change.unchanged} unchanged</summary>
      <ul className="mt-2 space-y-0.5 font-mono text-[11px] text-zinc-400">
        {change.detail.added.map((c) => <li key={`a${label(c)}${c.version}`}>+ {label(c)} {c.version}</li>)}
        {change.detail.removed.map((c) => <li key={`r${label(c)}${c.version}`}>− {label(c)} {c.version}</li>)}
        {change.detail.changed.map((c) => <li key={`c${label(c)}`}>~ {label(c)} {c.from} → {c.to}</li>)}
      </ul>
    </details>
  );
}

/** Advisory database-change evidence for the commit about to deploy. Never changes readiness. */
export function DatabaseChangesNote({ evidence }: { evidence: DatabaseChangeEvidence }) {
  const short = (sha: string) => sha.slice(0, 12);
  if (evidence.status === "detected") return (
    <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-[12px] text-amber-200" aria-label="Database changes">
      <p>This commit changes database migrations since the last successful deployment here (<span className="font-mono">{short(evidence.since)}</span>). Review the migration and its rollback before dispatching.</p>
      <ul className="mt-2 space-y-0.5 font-mono text-[11px] text-amber-100/90">{evidence.paths.slice(0, 10).map((p) => <li key={p}>{p}</li>)}{evidence.paths.length > 10 && <li>…and {evidence.paths.length - 10} more</li>}</ul>
      {evidence.truncated && <p className="mt-1 text-[11px] text-amber-200/80">The comparison lists at most 300 files, so more may have changed.</p>}
    </div>);
  const text = evidence.status === "none_detected" ? `No database migration files changed since the last successful deployment here (${short(evidence.since)})${evidence.truncated ? "; the comparison was truncated, so check large changes yourself" : ""}.`
    : evidence.status === "first_deployment" ? "First recorded deployment of this repository here, so database changes could not be compared."
    : evidence.status === "same_commit" ? "This commit is already the last successful deployment here."
    : "Database changes could not be compared for this commit.";
  return <p className="mt-3 text-[11px] text-zinc-400" aria-label="Database changes">{text}</p>;
}
