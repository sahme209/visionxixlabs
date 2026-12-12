import { cockpitOrigin } from "../lib/cockpitOrigin";
import { manageMembership, openWorkspaceMemberCockpit } from "../lib/memberCockpit";
import { UNLABELLED_WORKSPACE } from "../lib/workspaceLabel";
import { LocalV19AiPanel } from "../components/LocalV19AiPanel";
import { AgentGuardSetup } from "../components/AgentGuardSetup";
import { AgentKeyCheck } from "../components/AgentKeyCheck";
import { ENVIRONMENT_TIER_CHOICES, environmentSlugProblem, slugFromName, tierFromName } from "../../../lib/releaseops/environmentSlug";
import { parseRolloutWindow, rolloutBatches, rolloutWindowLabel, rolloutWindowText } from "../../../lib/runnerDeploy/rolloutKernel";
import { onFailureLabel } from "../../../lib/runnerDeploy/guidedFailure";
import { humanError, plainError } from "../lib/errorMessages";
import { useDesktopUsage, type DesktopUsageRead } from "../lib/useDesktopUsage";
import { DESKTOP_PRODUCT_NAME } from "../lib/desktopMetadata";
import {GovernanceWorkspacePreview} from './GovernanceWorkspacePreview';
import {OutlookIntegrationCard} from '../components/OutlookIntegrationCard';
import { SignalProviderConnections } from "../components/SignalProviderConnections";
import { AiCallLogView } from "./AiCallLogView";
import { activeFreezeLabel, authorityFor, windowStatusText, type EnvironmentListItem } from "../components/deploy/deployShared";
import {ProviderLogo,ProviderLogoGroup,type CatalogProvider} from "../components/CatalogIcon";
import { Disclosure } from "../components/Disclosure";
import { connectionStatusLabel, isVerifiedIntegrationStatus } from "../lib/integrationStatusPresentation";
import {type DesktopUsageSummary} from "../../../lib/desktop/desktopBillingSummary";
import { AGENT_PROFILES } from "../../../lib/axiom/agentRuntime/agentProfiles";
import { ROLE_TEMPLATES } from "../../../lib/members/roleTemplates";
import { checkFreezeEndJustification, FREEZE_END_WHY_MAX_LENGTH, FREEZE_END_WHY_MIN_LENGTH } from "../../../lib/releaseops/freezeEndJustification";
import { EnvironmentConfigurationPanel } from "../components/EnvironmentConfigurationPanel";
import { RolloutStrategyHelper } from "../components/RolloutStrategyHelper";
import { AuditIntegrityPanel } from "../components/AuditIntegrityPanel";
import { AuditRetentionPanel } from "../components/AuditRetentionPanel";
import { Keyholders } from "../components/Keyholders";
import {AzureGuidedConnection} from "../components/AzureGuidedConnection";
import {AwsGuidedConnection} from "../components/AwsGuidedConnection";
import {GcpGuidedConnection} from "../components/GcpGuidedConnection";
import { AwsReadOnlyEnrollment } from "../components/AwsReadOnlyEnrollment";
import { AzureReadOnlyEnrollment } from "../components/AzureReadOnlyEnrollment";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-shell";
import { openCockpitPage } from "../lib/cockpitLinks";
import { COCKPIT_ONLY_PAGES, COCKPIT_SETUP_PAGES } from "../lib/cockpitParity";
import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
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
  ScrollText,
  ArrowUpRight,
  X,
} from "lucide-react";
import { normalizeTags, plainTags, splitTagText } from "../../../lib/releaseops/environmentTags";
import { formatInRuleZone, formToRule, parseChangeWindowRule, ruleToForm, WEEKDAYS, type Weekday } from "../../../lib/releaseops/environmentChangeWindow";
import { ApiKeysSection, DeploymentChecksSection, TenantsSection } from "../components/WorkspaceAdminSections";
import { WorkspaceHealthPanel } from "../components/WorkspaceHealthPanel";
import { inviteExpiryLabel, inviteSentLabel } from "../../../lib/members/pendingInvites";
import { desktopClient, type ServiceDeploymentTarget, type HostingTargetView, type EnterpriseAiUsageView, type VerifiedDesktopIdentity, type WorkspaceMember, type WorkspaceCustomRole, type PendingWorkspaceInvite } from "../lib/desktopClient";
import { StatusIconChip } from "../components/StatusBadge";
import { desktopUpdateState } from "../../../lib/desktop/desktopVersionCompare";
import { DESKTOP_DISTRIBUTION } from "../lib/distribution";
import { useManagedPolicy } from "../lib/managedPolicyStore";
import { AppUpdateSettings } from "../components/AppUpdates";
import { useSearchShortcut } from "../lib/useSearchShortcut";
import { PageTabPanel, PageTabs, pageTabId } from "../components/PageTabs";
import { readRememberedTab, useRememberedTab, writeRememberedTab } from "../lib/rememberedTab";
import { signOutDesktopCredentials } from "../lib/activeDesktopCredential";
import { AuditLogExport } from "../components/AuditLogExport";
import { AuditStreamsPanel } from "../components/AuditStreamsPanel";
import { EvidenceSchedulesPanel } from "../components/EvidenceSchedulesPanel";
import { PrivilegedAccessPanel } from "../components/PrivilegedAccessPanel";
import { ReservoirPanel } from "../components/Reservoir";
import { PlanStatement } from "../components/PlanStatement";
import { EvidencePackForm } from "../components/EvidencePackDownload";
import { BRANCH_RULES_CHANGED, BRANCH_RULE_REQUESTED, RuleCover, takeRequestedBranchRule } from "../components/RuleCover";
import { branchPolicyBlockers, deployTargetProblems, identityProviderProblems, planSummary } from "../lib/settingsForms";
import { normalizeAiProviderStatus, toggleApprovedModel, setApprovedGatewayDefault, removeUnavailableGatewayApprovals, isModelApproved, isConcreteGatewayModelId, type ModelPolicy, type ProviderModels } from "../lib/aiProviderStatus";
import { readNeedsYouAlertsEnabled, writeNeedsYouAlertsEnabled } from "../lib/needsYouAlerts";
import { playbookRoleLabel, sentenceCase } from "../lib/releaseLabels";
import { markNotificationPrefDirty, notifyResult, openExternal, type NotificationRequestResult } from "../lib/notifications";
import {
  readDesktopPreferences,
  writeDesktopPreferences,
  type DesktopPreferences,
} from "../lib/preferences";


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

type IntegrationPage = "connections" | "signals" | "cloud";
const integrationPages: ReadonlyArray<{ id: IntegrationPage; label: string }> = [
  { id: "connections", label: "Apps & chat" },
  { id: "signals", label: "Release signals" },
  { id: "cloud", label: "Cloud accounts" },
];

type Section =
  | "general"
  | "profile"
  | "appearance"
  | "plan"
  | "agents"
  | "models"
  | "ai-calls"
  | "permissions"
  | "git"
  | "integrations"
  | "environments"
  | "identity"
  | "audit"
  | "access"
  | "api-keys"
  | "checks"
  | "tenants";
/** A Settings section other screens (the ☰ menu, Agent, Home setup) can open directly. */
export type SettingsSection = Section;

const sectionKeywords: Record<Section, string> = {
  general: "startup notifications account installed desktop version updates releases about",
  profile: "name email session sign out logout",
  appearance: "theme density motion contrast accessibility",
  plan: "billing subscription tokens cost usage",
  agents: "chat keyboard enter conversation queue interrupt approvals key check credentials secrets cloud keys claude code cursor hook guard connect agent",
  models: "AI providers gateway approved models",
  "ai-calls": "AI call log provider calls latency tokens errors timeouts circuit breaker engines",
  permissions: "permissions roles people invite team organization access governance",
  git: "source control branches attribution pull requests",
  integrations: "connections connectors providers",
  environments: "cloud deployment AWS Azure",
  identity: "OIDC SAML SCIM enterprise authentication sign-in single sign-on approve from chat slack microsoft teams votes enterprise admins linked workspaces",
  audit: "audit log export evidence integrity history compliance retention legal hold ediscovery",
  access: "privileged access just in time elevation break glass temporary admin access review certify revoke",
  "api-keys": "API keys tokens CI automation scopes permissions revoke secrets:read deploy:request",
  checks: "deployment checks blocking advisory CI results tests scans",
  tenants: "tenants customers rings rollout dedicated environments",
};

type SettingsGroup = "account" | "team" | "ai" | "delivery";
const settingsGroups: ReadonlyArray<{ id: SettingsGroup; label: string }> = [
  { id: "account", label: "Account" },
  { id: "team", label: "Team & security" },
  { id: "ai", label: "AI" },
  { id: "delivery", label: "Delivery" },
];
const settingsGroupIds = settingsGroups.map(group => group.id);
const sections: Array<{ id: Section; label: string; icon: typeof CircleUserRound; group: SettingsGroup }> = [
  { id: "general", group: "account", label: "General", icon: Settings2 },
  { id: "profile", group: "account", label: "Profile", icon: CircleUserRound },
  { id: "appearance", group: "account", label: "Appearance", icon: Palette },
  { id: "plan", group: "account", label: "Usage & billing", icon: CreditCard },
  { id: "permissions", group: "team", label: "Members", icon: ShieldCheck },
  { id: "identity", group: "team", label: "Identity", icon: KeyRound },
  { id: "audit", group: "team", label: "Audit", icon: ScrollText },
  { id: "access", group: "team", label: "Privileged access", icon: KeyRound },
  { id: "api-keys", group: "team", label: "API keys", icon: KeyRound },
  { id: "agents", group: "ai", label: "Agents", icon: Bot },
  { id: "models", group: "ai", label: "Models", icon: Code2 },
  { id: "ai-calls", group: "ai", label: "AI calls", icon: Activity },
  { id: "environments", group: "delivery", label: "Environments", icon: Server },
  { id: "checks", group: "delivery", label: "Checks", icon: ShieldCheck },
  { id: "tenants", group: "delivery", label: "Tenants", icon: Server },
  { id: "git", group: "delivery", label: "Git & PRs", icon: GitBranch },
  { id: "integrations", group: "delivery", label: "Integrations", icon: Link2 },
];
const sectionIds = sections.map(section => section.id);
/** Per-device memory of the Settings group and sub-section (a convenience; see rememberedTab). */
export const SETTINGS_GROUP_STORAGE_KEY = "v19.settings.group";
export const SETTINGS_SECTION_STORAGE_KEY = "v19.settings.section";
function groupOf(section: Section): SettingsGroup { return sections.find(item => item.id === section)?.group ?? "account"; }
function firstSectionOf(group: SettingsGroup): Section { return sections.find(item => item.group === group)?.id ?? "general"; }
/** Every Settings section with its group and search words, for ⌘K. */
export const SETTINGS_SEARCH: ReadonlyArray<{ section: SettingsSection; label: string; group: string; keywords: string }> =
  sections.map(entry => ({ section: entry.id, label: entry.label, group: settingsGroups.find(group => group.id === entry.group)?.label ?? "", keywords: sectionKeywords[entry.id] }));
function sectionMatches(section: (typeof sections)[number], query: string) { return `${section.label} ${sectionKeywords[section.id]}`.toLowerCase().includes(query); }
/** Restores the remembered sub-section when it belongs to the remembered group, otherwise opens that group's first section. */
function rememberedSection(group: SettingsGroup): Section {
  const stored = readRememberedTab<Section | "">(SETTINGS_SECTION_STORAGE_KEY, sectionIds, "");
  return stored && groupOf(stored) === group ? stored : firstSectionOf(group);
}

export function SettingsView({ identity, initialSection, onClose, onOpenDeployments, onSignOut, desktopUsage, usageRequest }: { onOpenDeployments?: () => void; onSignOut?: () => Promise<void>; identity: VerifiedDesktopIdentity; initialSection?: Section; desktopUsage?: DesktopUsageRead; usageRequest?: number; onClose?: () => void }) {
  const [governancePreview, setGovernancePreview] = useState<"records" | "limits">();
  const [search, setSearch] = useState("");
  const [rememberedGroup, rememberGroup] = useRememberedTab<SettingsGroup>(SETTINGS_GROUP_STORAGE_KEY, settingsGroupIds, "account");
  const [active, setActive] = useState<Section>(() => initialSection ?? rememberedSection(rememberedGroup));
  const activeGroup = groupOf(active);
  /** Last sub-section opened in each group during this visit, so switching groups returns to it. */
  const lastInGroup = useRef(new Map<SettingsGroup, Section>([[groupOf(active), active]]));
  const sectionContent = useRef<HTMLDivElement>(null);
  const sectionNav = useRef<HTMLElement>(null);
  const sectionSearch = useRef<HTMLInputElement>(null);
  const focusSectionOnChange = useRef(Boolean(initialSection));
  const windowRoot = useRef<HTMLDivElement>(null);
  const closeWindow = useRef(onClose);
  closeWindow.current = onClose;
  // Settings is a window over the page: focus moves into it, and Escape closes it once nothing inside
  // (a field, a dialog, the section pane) has used the key. Listening on the document covers focus left on the page.
  useEffect(() => {
    const root = windowRoot.current;
    if (root && closeWindow.current && !root.contains(document.activeElement)) root.focus({ preventScroll: true });
    function onKeyDown(event: KeyboardEvent) {
      if (!closeWindow.current || event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable], [role="dialog"], [role="alertdialog"]'))) return;
      event.preventDefault();
      closeWindow.current();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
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
    if (initialSection) openSection(initialSection, false);
  }, [initialSection, usageRequest]);

  /** Selects a section (and therefore its group and sub-tab). `remember` is false for deep links from elsewhere in the app. */
  function selectSection(section: Section, remember = true) {
    lastInGroup.current.set(groupOf(section), section);
    if (remember) {
      rememberGroup(groupOf(section));
      writeRememberedTab(SETTINGS_SECTION_STORAGE_KEY, section);
    }
    setActive(section);
  }

  function openSection(section: Section, remember = true) {
    setSearch("");
    if (section === active) {
      if (remember) selectSection(section);
      sectionContent.current?.focus();
      return;
    }
    focusSectionOnChange.current = true;
    selectSection(section, remember);
  }

  function openGroup(group: SettingsGroup) {
    if (group === activeGroup) return;
    selectSection(lastInGroup.current.get(group) ?? firstSectionOf(group));
  }

  const query = search.trim().toLowerCase();
  const searchResults = query ? sections.filter(section => sectionMatches(section, query)) : [];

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
    <div ref={windowRoot} tabIndex={-1} className="settings-workbench studio-settings relative flex min-h-0 flex-1 flex-col bg-axiom-bg focus:outline-hidden">
      <header className="studio-settings-heading">
        <div>
          <h1>Settings</h1>
          <p>Workspace, team, security and your preferences.</p>
        </div>
        {onClose && <button data-help-id="settings.workspace.back-to-workspace" data-settings-close type="button" onClick={onClose} aria-label="Back to workspace" title="Close settings (Esc)" className="studio-settings-close"><X aria-hidden className="h-4 w-4" /></button>}
      </header>
      <div className="studio-settings-grid grid min-h-0 flex-1">
        <nav ref={sectionNav} aria-label="Settings sections" className="studio-settings-tabs">
          <p className="studio-settings-nav-label">Workspace settings</p>
          <div className="studio-settings-tabs-top">
            <label className="studio-settings-tabs-search flex items-center gap-2 rounded-lg border border-white/8 bg-white/2.5 px-2.5 py-2 text-zinc-500">
              <Search aria-hidden className="h-3.5 w-3.5 shrink-0" />
              <input data-help-id="settings.workspace.section-search" ref={sectionSearch} type="search" aria-label="Search settings" aria-keyshortcuts="/" placeholder="Search settings" value={search} onChange={event => setSearch(event.target.value)} className="min-w-0 w-full bg-transparent text-xs text-zinc-200 outline-hidden placeholder:text-zinc-400" />
              <kbd aria-hidden="true" className="studio-settings-search-key">/</kbd>
            </label>
            <div className="studio-settings-tabs-workspace">
              <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-400">Current workspace</p>
              <p className="mt-1 truncate text-xs text-white" title={identity.organizationId}>{identity.workspaceName ?? identity.organizationId}</p>
              <p className="mt-0.5 text-[12px] text-zinc-400">{identity.kind === "desktop_session" ? "Signed in on this computer" : "Signed in with an administrator key"}</p>
            </div>
          </div>
          {query ? <div className="studio-settings-search-results" aria-label="Matching settings">
            {searchResults.length === 0 && <p role="status" className="px-3 py-2 text-xs text-zinc-500">No matching settings.</p>}
            {settingsGroups.map(group => {
              const visible = searchResults.filter(section => section.group === group.id);
              return visible.length > 0 && <div key={group.id} role="group" aria-label={group.label} className="studio-settings-search-group">
                <p className="studio-settings-search-group-label">{group.label}</p>
                {visible.map(({ id, label, icon: Icon }) => (
                  <button data-help-id="settings.workspace.section-select"
                    key={id}
                    type="button"
                    onClick={() => openSection(id)}
                    aria-current={active === id ? "page" : undefined}
                    className={`relative flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] ${active === id ? "bg-white/6 text-white" : "text-zinc-400 hover:text-zinc-200"}`}
                  >
                    <Icon aria-hidden className="h-[14px] w-[14px]" strokeWidth={1.75} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>;
            })}
          </div> : <>
            <PageTabs idPrefix="settings-group" label="Settings groups" tabs={settingsGroups} current={activeGroup} onChange={openGroup} className="studio-settings-group-tabs" />
            {settingsGroups.map(group => <PageTabPanel key={group.id} tabsPrefix="settings-group" id={group.id} current={activeGroup} className="studio-settings-group-panel">
              <PageTabs idPrefix="settings-section" label={`${group.label} sections`} tabs={sections.filter(section => section.group === group.id)} current={active} onChange={section => selectSection(section)} className="studio-settings-sub-tabs" />
            </PageTabPanel>)}
          </>}
          <button type="button" className="studio-settings-nav-footer" onClick={() => void open(`${cockpitOrigin()}/control`).catch(() => undefined)}>
            <span>Web cockpit</span><ArrowUpRight aria-hidden className="h-3.5 w-3.5" />
          </button>
        </nav>

        <div ref={sectionContent} role="region" aria-label="Current settings section" tabIndex={-1} onKeyDown={event => {
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
            (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable], [role="dialog"], [role="alertdialog"]'))) return;
          const selected = sectionNav.current?.querySelector<HTMLButtonElement>(`#${pageTabId("settings-section", active)}, button[aria-current="page"]`);
          const target = selected ?? sectionSearch.current;
          if (!target) return;
          event.preventDefault();
          target.focus();
        }} className="min-h-0 min-w-0 overflow-y-auto studio-settings-content"><div className="w-full">
          {preferenceReadFailed && active !== "general" && <p role="alert" className="studio-settings-preference-issue">{preferenceReadIssue}</p>}
          {error && <div role="alert" className="mb-4 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>}
          {savingPreferences && <p role="status" className="mb-4 text-xs text-zinc-400">Saving on this computer…</p>}
          {saved && <div role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"><Check className="h-4 w-4" />Saved on this computer.</div>}
          <PageTabPanel tabsPrefix="settings-section" id={active} current={active} className="studio-settings-section-panel">
          <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className="sr-only">Settings controls</legend>
          {active === "general" && <GeneralSection identity={identity} onOpenSection={openSection} {...preferenceControls} preferenceReadFailed={preferenceReadFailed} onOpenGovernance={() => setGovernancePreview("records")} onOpenExecutionLimits={() => setGovernancePreview("limits")} />}
          {active === "profile" && <ProfileSection identity={identity} {...preferenceControls} onRequestSignOut={() => setShowSignOut(true)} />}
          {active === "appearance" && <AppearanceSection {...preferenceControls} />}
          {active === "plan" && (desktopUsage ? <PlanSection identity={identity} read={desktopUsage} /> : <StandalonePlanSection identity={identity} />)}
          {active === "agents" && <AgentsSection {...preferenceControls} />}
          {active === "models" && <ModelsSection canAdminister={identity.kind === "api_key" || !identity.role || identity.role === "owner" || identity.role === "admin"} />}
          {active === "ai-calls" && <AiCallLogView embedded />}
          {active === "permissions" && <PermissionsSection identity={identity} hideOwnEmail={prefs?.hide_email ?? false} />}
            {active === "git" && <GitSection />}
          {active === "environments" && <EnvironmentsSection identity={identity} onOpenDeployments={onOpenDeployments} />}
          {active === "identity" && <IdentityPages identity={identity} />}
          {active === "audit" && <AuditSection identity={identity} onOpenAuditLog={() => void openAuditLog()} openFailed={auditLogOpenFailed} />}
          {active === "access" && <section aria-label="Privileged access" className="space-y-4">
            <SectionHeading title="Privileged access" detail="Ask for a higher role for a limited time with a reason; another owner or admin approves it and it ends on its own. Owners and admins also review break-glass use and run access reviews. Same rules as the cockpit; API keys never get an elevation." />
            <PrivilegedAccessPanel />
          </section>}
          {active === "integrations" && <IntegrationsSection identity={identity} />}
          {active === "api-keys" && <ApiKeysSection canManage={identity.role === "owner" || identity.role === "admin"} />}
          {active === "checks" && <DeploymentChecksSection />}
          {active === "tenants" && <TenantsSection />}
          </fieldset>
          </PageTabPanel>
        </div></div>
      </div>

      {showSignOut && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" role="dialog" aria-modal="true" aria-labelledby="sign-out-title">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-axiom-surface p-4 shadow-2xl">
            <h2 id="sign-out-title" className="text-lg font-semibold">Log out?</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-400">You’ll be logged out of {DESKTOP_PRODUCT_NAME} on this device. Externally running workflows are not canceled.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button data-help-id="settings.workspace.sign-out-cancel" type="button" onClick={() => setShowSignOut(false)} className="rounded-lg px-4 py-2 text-sm text-zinc-400 hover:bg-white/5 hover:text-white">Cancel</button>
              <button data-help-id="settings.workspace.sign-out-confirm" type="button" onClick={() => void signOut()} className="btn-primary">Log out</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export { COCKPIT_ONLY_PAGES } from "../lib/cockpitParity";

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
    try { await openCockpitPage("/download"); }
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
      <WorkspaceNameFact key={`name-${identity.organizationId}`} name={identity.workspaceName} named={identity.workspaceNamed} canRename={identity.kind === "desktop_session" && (identity.role === "owner" || identity.role === "admin")} />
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
        {id: "environments", title: "Environments", description: "Where verified commits deploy, and the approvals and rules each one needs.", action: "Review environments"},
        {id: "models", title: "Models & AI", description: "Which AI models the Agent may use, and the workspace default.", action: "Review models"},
        {id: "identity", title: "Security", description: "Company sign-in, approving from Slack or Teams, and enterprise identity.", action: "Review identity"},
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
      <ActionRow title="Organization governance" detail="Approval rules and policy changes are proposed and approved in the web cockpit. Roles and invitations are under Permissions in this app." action={<WebButton href="/control/governance" label="Open governance" />} />
    </section>
    <section className="studio-settings-overview-links" aria-label="More in the web cockpit">
      <h2>More in the web cockpit</h2>
      <p className="studio-settings-cockpit-lead">Admin pages that open in your browser.</p>
      <ul className="studio-settings-cockpit-links">
        {[...COCKPIT_ONLY_PAGES, ...COCKPIT_SETUP_PAGES].map(page => <li key={page.path}><button data-help-id="settings.workspace.browser-handoff" type="button" title={page.detail} onClick={() => void openCockpitPage(page.path)}><span>{page.title}</span><small>{page.detail}</small><ChevronRight aria-hidden="true" /></button></li>)}
      </ul>
    </section>
    <section className="studio-settings-overview-links" aria-label="Notifications">
      <h2>Notifications</h2>
      {preferenceReadFailed && <p role="alert" className="studio-settings-preference-issue">{preferenceReadIssue}</p>}
      <NotificationPreference prefs={prefs} onSave={onSave} preferencesLocked={preferencesLocked}/>
      <LockedRow title="Keep following after a restart" detail="Deployments and approvals you were following pick up where they left off when V19 starts again." />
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
        : <><AppUpdateSettings />
          <ActionRow title="Release notes and installers" detail="Website deployments do not replace this installed app. Every desktop release, with its signatures and checksums, is on the download page." action={<button data-help-id="settings.workspace.desktop-release-review" type="button" onClick={() => void reviewReleases()} className="btn-secondary gap-1.5">Review releases<ChevronRight className="h-3.5 w-3.5" /></button>} /></>}</>}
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
  const [needsYouAlerts, setNeedsYouAlerts] = useState(readNeedsYouAlertsEnabled);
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
    <ToggleRow title="Alert me when something needs me" detail={`${needsYouAlerts ? "On" : "Off"}: while V19 is in the background, a new approval waiting on you or a failed deploy shows a notification; going back to V19 opens it. Uses System notifications above.`}
      enabled={needsYouAlerts && enabled} disabled={!enabled}
      onToggle={() => { const next = !needsYouAlerts; writeNeedsYouAlertsEnabled(next); setNeedsYouAlerts(next); }}/>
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

export function WorkspaceNameFact({name, named, canRename}: {name?: string; /** False when the label is a fallback, not a saved name. */ named?: boolean; canRename: boolean}) {
  const [current, setCurrent] = useState(name ?? "");
  const [hasName, setHasName] = useState(named !== false && Boolean(name));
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
    setCurrent(result.data.name); setDraft(result.data.name); setHasName(true); setEditing(false);
    setStatus({tone: "ok", text: "Workspace renamed. Members see the new name the next time their app checks access."});
  }
  return <div><dt>Workspace name</dt><dd>
    {editing ? <span className="flex flex-wrap items-center gap-2">
      <input aria-label="Workspace name" value={draft} maxLength={80} onChange={event => setDraft(event.target.value)} className="rounded border border-white/10 bg-transparent px-2 py-1 text-sm" />
      <button type="button" disabled={saving} onClick={() => void save()} className="btn-primary btn-sm">{saving ? "Saving…" : "Save name"}</button>
      <button type="button" disabled={saving} onClick={() => { setEditing(false); setDraft(current); setStatus(undefined); }} className="px-2 py-1 text-xs text-zinc-400">Cancel</button>
    </span> : <span className="flex flex-wrap items-center gap-2">
      <span>{current || UNLABELLED_WORKSPACE}</span>
      {!hasName && <span className="text-xs text-zinc-500">(no name saved yet)</span>}
      {canRename && <button type="button" onClick={() => { if (!hasName) setDraft(""); setEditing(true); }} className="btn-secondary btn-sm">{hasName ? "Rename" : "Name this workspace"}</button>}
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

type MembershipRead = { currentUserId: string; currentRole: string | null; capabilities: string[]; members: WorkspaceMember[]; customRoles?: WorkspaceCustomRole[]; customRolesAvailable?: boolean; pendingInvites?: PendingWorkspaceInvite[] | null };
/** Built-in roles a custom role can narrow (owners and admins always keep their full role). */
const CUSTOM_ROLE_BASES = new Set<WorkspaceMember["role"]>(["operator", "security_reviewer", "finance_viewer", "read_only"]);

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
        onClick={onOpenPermissions}>View members</button>
    </div>
  </section>;
}

const ROLE_NAMES: Record<NonNullable<VerifiedDesktopIdentity["role"]>, string> = { owner: "Owner", admin: "Admin", operator: "Operator", security_reviewer: "Security reviewer", finance_viewer: "Finance viewer", read_only: "Read only" };
const roleName = (role: string) => ROLE_NAMES[role as keyof typeof ROLE_NAMES] ?? playbookRoleLabel(role);

/** "Hide email address": only the first two letters and the domain, wherever your own email shows. */
export function maskEmail(email: string): string {
  return email.includes("@") ? email.replace(/^(.{2}).*(@.*)$/, "$1••••$2") : email;
}

function ProfileSection({ identity, prefs, onSave, preferencesLocked, onRequestSignOut }: PreferenceSectionProps & { identity: VerifiedDesktopIdentity; onRequestSignOut: () => void }) {
  const email = identity.email ?? (identity.kind === "api_key" ? "Administrator key, no email" : "Not on your account");
  const shownEmail = prefs?.hide_email ? maskEmail(email) : email;
  const workspaceName = identity.workspaceName?.trim();
  return <div>
    <SectionHeading title="Profile" detail="Who is signed in on this computer. Your name and email come from your V19 account, so the app can't change them." />
    <Group label="Signed in as">
      <div className="settings-profile-facts">
      <InfoRow label="Name" value={identity.displayName?.trim() || "Not set on your account"} />
      <InfoRow label="Email" value={shownEmail} />
      {identity.role && <InfoRow label="Role" value={ROLE_NAMES[identity.role] ?? identity.role} />}
      <InfoRow label="Workspace" value={workspaceName || identity.organizationId} mono={!workspaceName} />
      {workspaceName && <InfoRow label="Workspace ID" value={identity.organizationId} mono />}
      <InfoRow label="Signed in with" value={identity.kind === "desktop_session" ? "Your browser" : "Administrator key"} />
      </div>
      <ToggleRow title="Hide email address" detail="Shows only the first two letters of your email in this app." enabled={prefs?.hide_email ?? false} disabled={preferencesLocked || !prefs} onToggle={() => prefs && void onSave({ ...prefs, hide_email: !prefs.hide_email })} />
    </Group>
    <Group label="Privacy">
      <ToggleRow title="Send crash reports" detail="Off unless you turn it on. A crash sends the error, app version, operating system and open screen to V19 only. Account, workspace, emails, links, file paths, IDs and credentials are removed first, on this device and again on our server." enabled={prefs?.crash_reports_enabled === true} disabled={preferencesLocked || !prefs} onToggle={() => prefs && void onSave({ ...prefs, crash_reports_enabled: prefs.crash_reports_enabled !== true })} />
    </Group>
    <div className="mt-4 flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/2 p-4">
      <div><p className="text-sm text-zinc-200">Log out on this computer</p><p className="mt-1 text-xs text-zinc-500">Removes the saved sign-in from this computer's keychain. Your account and workspace stay as they are.</p></div>
      <button data-help-id="settings.workspace.sign-out-open" type="button" onClick={onRequestSignOut} className="btn-secondary gap-2"><LogOut className="h-3.5 w-3.5" />Log out</button>
    </div>
  </div>;
}

function AppearanceSection({ prefs, onSave, preferencesLocked }: PreferenceSectionProps) {
  return <div>
    <SectionHeading title="Appearance" detail="Saved on this computer and applied right away across the app." />
    <Group label="Theme">
      <SelectRow title="Theme" detail="Choose light or dark, or follow your computer's appearance setting." value={prefs?.theme ?? "dark"} disabled={preferencesLocked || !prefs} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "system", label: "System" }]} onChange={(value) => prefs && void onSave({ ...prefs, theme: value as DesktopPreferences["theme"] })} />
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
  const { usage, verifiedAt, error: usageError, loading, refreshing, refresh } = read;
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
    <div className="mb-4 flex items-center justify-between gap-4 text-xs text-zinc-500"><span>Changes made in the cockpit refresh when this window regains focus.</span><button data-help-id="settings.workspace.usage-refresh" type="button" disabled={refreshing ?? loading} onClick={refresh} className="shrink-0 text-zinc-200 underline disabled:opacity-40">Refresh plan and usage</button></div>
    {verifiedAt !== undefined && <p className="mb-4 text-xs text-zinc-400">Last checked <time dateTime={new Date(verifiedAt).toISOString()}>{new Date(verifiedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time></p>}
    <div className="grid gap-4 sm:grid-cols-2">
      {snapshot ? <>
        <SummaryCard label="Workspace plan" value={snapshot.plan.available?planSummary(snapshot.plan).value:"Unavailable"} detail={snapshot.plan.available?planSummary(snapshot.plan).detail:"Current subscription state could not be verified"}/>
        <SummaryCard label="Desktop access" value={access.allowed?"Active":access.title} detail={access.message||(access.allowed?"Confirmed when this computer signed in":"")}/>
      </> : legacy ? <>
        <SummaryCard label="Access model" value={accessModel} detail={access.title} />
        <SummaryCard label="Access state" value={isNoPlan ? "No plan" : isNoChargeAccess ? "Active" : sentenceCase(access.billingStatus)} detail={isNoPlan ? "Being signed in doesn't mean you have a trial or paid plan" : isNoChargeAccess ? "Provisioned for this workspace; no billing setup is required" : access.currentPeriodEndsAt ? `Period ends ${new Date(access.currentPeriodEndsAt).toLocaleDateString()}` : "Managed by your workspace agreement"} />
      </> : <>
        <SummaryCard label="Workspace plan" value={usageError?"Couldn't check":"Checking…"} detail={usageError?"The billing service didn't answer, so no plan is assumed":"Shown once the billing service answers"}/>
        <SummaryCard label="Desktop access" value={access.allowed?"Active":access.title} detail={access.message||(access.allowed?"Confirmed when this computer signed in":"")}/>
      </>}
    </div>
    <div className="mt-4 rounded-xl border border-white/[0.07] bg-white/2.5 p-4">
      {snapshot ? <>
        <p className="text-sm text-zinc-200">{snapshot.plan.available?`${snapshot.plan.label} workspace plan`:"Couldn't check plan and usage"}</p>
        <p className="mt-1 text-xs leading-5 text-zinc-500">Billing records and verified credits are shared with the cockpit. A balance is not permission to run an Agent or bypass approvals.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button data-help-id="settings.workspace.billing-cockpit-current" type="button" onClick={()=>void open(`${cockpitOrigin()}/control/usage-billing`).catch(()=>setError("The billing cockpit could not be opened."))} className="text-xs text-zinc-200 underline">View billing in cockpit</button>
          {snapshot.plan.available&&snapshot.plan.hasCustomer&&snapshot.canManageBilling&&(identity.role==="owner"||identity.role==="admin")&&<button data-help-id="settings.workspace.billing-portal-current" type="button" disabled={opening} onClick={()=>void openBillingPortal()} className="btn-primary disabled:opacity-50">{opening?"Opening…":"Open billing"}</button>}
        </div>
        {error&&<p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
      </> : !legacy ? <div>
        <p className="text-sm text-zinc-200">{usageError?"Couldn't check plan and usage":"Checking current plan and usage…"}</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {usageError&&<button data-help-id="settings.workspace.usage-retry" type="button" disabled={refreshing ?? loading} onClick={refresh} className="btn-secondary">{(refreshing ?? loading)?"Checking…":"Try again"}</button>}
          <button data-help-id="settings.workspace.billing-cockpit-legacy" type="button" onClick={()=>void open(`${cockpitOrigin()}/control/usage-billing`).catch(()=>setError("The billing cockpit could not be opened."))} className="text-xs text-zinc-200 underline">View billing in cockpit</button>
        </div>
        {error&&<p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
      </div> : isNoPlan ? (
        <div>
          <p className="craft-empty-line">No subscription is attached to this workspace</p>
          <p className="mt-1 max-w-xl text-xs leading-5 text-zinc-500">{access.allowed ? "Identity sign-in is active." : "Check the service sign-in status."} This status alone doesn't confirm a trial, pilot or paid plan.</p>
        </div>
      ) : isNoChargeAccess ? (
        <div>
          <p className="text-sm text-zinc-200">{access.planTier === "trial" ? "Trial access is active" : "Pilot access is active"}</p>
          <p className="mt-1 max-w-xl text-xs leading-5 text-zinc-500">This workspace has approved no-charge access. No card, Stripe customer, or checkout is needed, and production safeguards remain enforced.</p>
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-4"><div><p className="text-sm text-zinc-200">Manage billing securely</p><p className="mt-1 max-w-xl text-xs leading-5 text-zinc-500">A short-lived portal session opens in Stripe. Card data is never collected by this app.</p></div><button data-help-id="settings.workspace.billing-portal-legacy" type="button" disabled={opening||(identity.role!=="owner"&&identity.role!=="admin")} onClick={() => void openBillingPortal()} className="btn-primary disabled:opacity-50">{opening ? "Opening…" : "Open billing"}</button></div>
          {error && <p role="alert" className="mt-4 text-xs text-red-300">{error}</p>}
          <p className="mt-4 border-t border-white/6 pt-4 text-[12px] leading-5 text-zinc-400">A return from Checkout does not grant access by itself. Verified subscription state remains authoritative.</p>
        </>
      )}
    </div>
    {usage&&!snapshot&&<p role="status" className="mt-4 text-xs leading-5 text-amber-200">This service version does not report the current plan or allowance. Review them in the cockpit; the access label above is not a current subscription receipt.</p>}
    <UsageSummaryCard usage={usage} error={usageError} canManage={identity.role==="owner"||identity.role==="admin"} refresh={refresh} refreshing={Boolean(refreshing ?? loading)}/>
  </div>;
}

/** One line on what this month's production services cost, matching the cockpit's Usage & billing page. */
function serviceDetail(s: Extract<NonNullable<DesktopUsageSummary["productionServices"]>, { available: true }>, money: (cents: number) => string): string {
  const free = `${s.freeServices} free${s.freeServices > 10 ? " for life (early sign-up)" : ""}.`;
  if (s.reason === "within_free") return `${free} Nothing to pay.`;
  if (s.reason === "before_charging_starts") return `${free} ${money(s.listCents)} at list price; charging starts 1 July 2027, so nothing is charged now.`;
  if (s.reason === "import_grace") return `${free} ${money(s.listCents)} at list price, waived during your import period.`;
  return `${free} ${money(s.chargedCents)} from your prepaid balance.`;
}

function UsageSummaryCard({usage,error,canManage,refresh,refreshing}:{usage:DesktopUsageSummary|null;error:string|null;canManage:boolean;refresh:()=>void;refreshing:boolean}) {
  const allowance=usage?.billingSnapshot?.allowance;
  const statement=usage?.statement;
  const budget = usage?.billingSnapshot?.budget;
  const limit = budget?.available ? budget.limit : null;
  const money=(cents:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(cents/100);
  return (
    <div className="mt-6">
      {!statement&&(usage||!error)&&<p className="mb-2 text-xs text-zinc-500">AI usage this month{usage ? ` (${usage.periodMonth})` : ""}</p>}
      {error && <SettingsNotice text={error} />}
      {!usage && !error && <p role="status" className="craft-loading">Loading…</p>}
      {/* Servers that send the statement get the live statement; older ones keep the cards below. */}
      {usage&&allowance&&statement&&<PlanStatement usage={usage} statement={statement} allowance={allowance} canManage={canManage&&Boolean(usage.billingSnapshot?.canManageBilling)} refresh={refresh} refreshing={refreshing}/>}
      {allowance&&!statement&&<div className="mb-4 grid gap-4 sm:grid-cols-2">
        <SummaryCard label="AI allowance remaining" value={allowance.available?money(allowance.includedRemainingCents):"Unavailable"} detail={allowance.available?`${money(allowance.poolCents)} current account allowance · ${money(allowance.heldCents)} held for unresolved requests`:"No zero balance is inferred when the credit service is unavailable"}/>
        <SummaryCard label="Credit bought and added" value={allowance.available?money(allowance.addOnCents):"Unavailable"} detail="Only verified paid records increase available credits"/>
      </div>}
      {allowance?.available && !statement && <ReservoirPanel allowance={{ poolCents: allowance.poolCents, includedRemainingCents: allowance.includedRemainingCents, heldCents: allowance.heldCents }} />}
      {budget && <div className="mb-4">
        <SummaryCard
          label="Monthly workspace AI budget"
          value={limit ? `${money(limit.remainingCents)} remaining` : budget.available ? "No limit set" : "Unavailable"}
          detail={limit ? `${money(limit.monthlyLimitCents)} monthly limit · Separate from prepaid credits`
            : budget.available ? "Prepaid credits still limit AI usage." : "The workspace AI budget could not be verified."}
        />
        {limit?.warningReached && <p className="studio-billing-warning mt-2 text-xs">Budget warning threshold reached.</p>}
      </div>}
      {usage && !statement && (usage.productionServices || usage.members !== undefined) && (
        <div className="mb-4 grid gap-4 sm:grid-cols-2">
          {usage.productionServices && <SummaryCard label="Production services this month" value={usage.productionServices.available ? String(usage.productionServices.services) : "Unavailable"} detail={!usage.productionServices.available ? "No count is inferred when the deployment records can't be read" : serviceDetail(usage.productionServices, money)} />}
          {usage.members !== undefined && <SummaryCard label="Members" value={usage.members === null ? "Unavailable" : String(usage.members)} detail="No per-member charge. Every role is free." />}
        </div>
      )}
      {usage && !statement && (
        <div className="grid gap-4 sm:grid-cols-3">
          <SummaryCard label="AI invocations" value={usage.aiInvocationCount.toLocaleString()} detail="Agent + automation calls this billing period" />
          <SummaryCard label="Tokens" value={`${(usage.aiInputTokens + usage.aiOutputTokens).toLocaleString()}`} detail={`${usage.aiInputTokens.toLocaleString()} in / ${usage.aiOutputTokens.toLocaleString()} out`} />
          <SummaryCard label="Attributed cost" value={`$${(usage.aiCostCents / 100).toFixed(2)}`} detail="VisionXIXLabs cost, not necessarily billed to you" />
        </div>
      )}
    </div>
  );
}

type AgentsPage = "behaviour" | "coding";
const agentsPages: ReadonlyArray<{ id: AgentsPage; label: string; hint: string }> = [
  { id: "behaviour", label: "How the Agent works", hint: "Conversation settings, profiles and the workspace Agent policy" },
  { id: "coding", label: "Connect a coding agent", hint: "Guard a coding agent on this computer and check it for exposed keys" },
];

function AgentsSection({ prefs, onSave, preferencesLocked }: PreferenceSectionProps) {
  const [page, setPage] = useState<AgentsPage>("behaviour");
  return <div>
    <SectionHeading title="Agents" detail="Conversation behavior is local. Authorization and production safety remain service enforced." />
    <PageTabs idPrefix="settings-agents" label="Agents pages" tabs={agentsPages} current={page} onChange={setPage} className="studio-settings-page-tabs" />
    <PageTabPanel tabsPrefix="settings-agents" id="coding" current={page} className="studio-settings-section-panel">
      <AgentGuardSetup />
      <AgentKeyCheck />
    </PageTabPanel>
    <PageTabPanel tabsPrefix="settings-agents" id="behaviour" current={page} className="studio-settings-section-panel">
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
    </PageTabPanel>
  </div>;
}

const ROLE_OPTIONS: Array<{ value: Exclude<WorkspaceMember["role"], "owner">; label: string }> = [
  { value: "admin", label: "Admin" },
  { value: "operator", label: "Operator" },
  { value: "security_reviewer", label: "Security reviewer (Approver)" },
  { value: "finance_viewer", label: "Finance viewer" },
  { value: "read_only", label: "Read only (Auditor)" },
];

const ROLE_SUMMARIES: Record<WorkspaceMember["role"], string> = {
  owner: "All controls, including admins and emergency production bypass.",
  admin: "Manage policy, integrations, members, GitHub changes, and deployments.",
  operator: "Runs deployments that are already approved, opens branches and pull requests, and runs scans. Approves deploys only when named in an approver group; cannot manage billing or members.",
  security_reviewer: "Read evidence and the audit log, and approve or reject Agent actions; cannot deploy or change code.",
  finance_viewer: "Read workspace access and usage only.",
  read_only: "Read workspace and repository context and the audit log; no changes or execution.",
};

type AuditPage = "log" | "evidence" | "retention" | "streams";
const auditPages: ReadonlyArray<{ id: AuditPage; label: string; hint: string }> = [
  { id: "log", label: "Log and export", hint: "Open the audit log, export it and check that it hasn't been changed" },
  { id: "evidence", label: "Evidence packs", hint: "Signed evidence per release, and scheduled packs for regulators" },
  { id: "retention", label: "Retention and holds", hint: "How long records are kept, and legal holds" },
  { id: "streams", label: "SIEM streams", hint: "Send audit events to your security tools" },
];

/** Settings → Audit: one job per page instead of one long scroll through six panels. */
function AuditSection({ identity, onOpenAuditLog, openFailed }: { identity: VerifiedDesktopIdentity; onOpenAuditLog: () => void; openFailed: boolean }) {
  const [page, setPage] = useState<AuditPage>("log");
  const manager = identity.role === "owner" || identity.role === "admin";
  return <section aria-label="Audit" className="space-y-4">
    <SectionHeading title="Audit" detail="Every deploy, approval, rollback and settings change is recorded. Review and export it, download signed evidence for a release, keep it as long as you need, and stream it to your SIEM." />
    {manager && <WorkspaceHealthPanel />}
    <PageTabs idPrefix="settings-audit" label="Audit pages" tabs={auditPages} current={page} onChange={setPage} className="studio-settings-page-tabs" />
    <PageTabPanel tabsPrefix="settings-audit" id="log" current={page} className="studio-settings-section-panel space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <button type="button" className="btn-secondary" aria-describedby="settings-audit-scope" onClick={onOpenAuditLog}>
          <FileText size={15} strokeWidth={1.75} aria-hidden="true" />View audit log
        </button>
        <AuditLogExport canExport={manager || identity.role === "security_reviewer" || identity.role === "read_only"} />
      </div>
      <span id="settings-audit-scope" className="sr-only">Opens Audit &amp; Security for the workspace selected in your browser. Access requires a workspace owner, administrator, security reviewer or read-only member.</span>
      {openFailed && <div role="alert"><ActionRow title="Couldn't open the audit log" detail="Your browser didn't open. Nothing changed." action={<button type="button" className="btn-secondary" onClick={onOpenAuditLog}>Try again</button>} /></div>}
      <AuditIntegrityPanel />
    </PageTabPanel>
    <PageTabPanel tabsPrefix="settings-audit" id="evidence" current={page} className="studio-settings-section-panel space-y-4">
      <EvidencePackForm />
      <EvidenceSchedulesPanel canManage={manager} />
    </PageTabPanel>
    <PageTabPanel tabsPrefix="settings-audit" id="retention" current={page} className="studio-settings-section-panel">
      <AuditRetentionPanel role={identity.role} />
    </PageTabPanel>
    <PageTabPanel tabsPrefix="settings-audit" id="streams" current={page} className="studio-settings-section-panel">
      <AuditStreamsPanel canManage={manager} />
    </PageTabPanel>
  </section>;
}

type PermissionPage = "people" | "roles";
const permissionPages: ReadonlyArray<{ id: PermissionPage; label: string }> = [
  { id: "people", label: "People" },
  { id: "roles", label: "Roles and what they allow" },
];

function PermissionsSection({ identity, hideOwnEmail = false }: { identity: VerifiedDesktopIdentity; hideOwnEmail?: boolean }) {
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
  const [permissionPage, setPermissionPage] = useState<PermissionPage>("people");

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

  const [pendingRole, setPendingRole] = useState<{ userId: string; role: Exclude<WorkspaceMember["role"], "owner">; customRoleId?: string | null } | null>(null);
  const customRoles = current?.data?.customRoles ?? [];
  const customRoleName = (id: string | null | undefined) => id ? customRoles.find((r) => r.id === id)?.name ?? "a custom role" : null;
  const pendingInvites = current?.data?.pendingInvites;
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);
  const [pendingCancel, setPendingCancel] = useState<string | null>(null);
  const [memberNote, setMemberNote] = useState<string | null>(null);
  // Resend/cancel feedback sits under Pending invitations, next to the buttons that caused it.
  const [inviteNoteState, setInviteNoteState] = useState<{ scope: typeof scope; text: string } | null>(null);
  const setInviteNote = (text: string | null) => setInviteNoteState(text === null ? null : { scope, text });
  const inviteNote = inviteNoteState?.scope === scope ? inviteNoteState.text : null;
  async function removeMember(userId: string) {
    setPendingRemoval(null); setMemberNote(null); setRoleSaved(null);
    if (!canManage || savingUserId || userId === currentUserId || desktopClient.config !== context || desktopClient.getContextRevision() !== revision) return;
    const who = members?.find((m) => m.userId === userId);
    setSaving({ scope, userId });
    try {
      const result = await desktopClient.removeWorkspaceMember(userId);
      if (activeScope.current !== scope || desktopClient.config !== context || desktopClient.getContextRevision() !== revision) return;
      setSaving(null);
      if (!result.ok) { setRead((prev) => ({ scope, data: prev?.scope === scope ? prev.data : null, error: humanError(result.error, "The member could not be removed. Refresh before trying again.") })); return; }
      setMemberNote(`Removed ${who?.displayName || who?.email || "the member"} from the workspace.${result.data.keysRevoked ? ` ${result.data.keysRevoked} API key${result.data.keysRevoked === 1 ? "" : "s"} they made ${result.data.keysRevoked === 1 ? "was" : "were"} revoked.` : ""}${result.data.auditRecorded ? "" : " The audit record could not be confirmed; check the audit log."}`);
      load();
    } catch {
      if (activeScope.current === scope) { setSaving(null); setRead((prev) => ({ scope, data: prev?.scope === scope ? prev.data : null, error: "The member could not be removed. Refresh before trying again." })); }
    }
  }
  // Sign out everywhere: a member (lost laptop, stolen session) or, for owners, everyone else.
  const iAmOwner = members?.find((m) => m.userId === currentUserId)?.role === "owner";
  const [pendingSignOut, setPendingSignOut] = useState<string | null>(null);
  async function signOutMember(target: string) {
    setPendingSignOut(null); setPendingRemoval(null); setPendingRole(null); setMemberNote(null); setRoleSaved(null);
    if (!canManage || savingUserId || target === currentUserId || desktopClient.config !== context || desktopClient.getContextRevision() !== revision) return;
    const who = target === "*" ? null : members?.find((m) => m.userId === target);
    const name = who?.displayName || who?.email || "the member";
    setSaving({ scope, userId: `signout:${target}` });
    try {
      const result = await desktopClient.signOutWorkspaceMember(target === "*" ? { everyone: true } : { userId: target });
      if (activeScope.current !== scope || desktopClient.config !== context || desktopClient.getContextRevision() !== revision) return;
      setSaving(null);
      if (!result.ok) {
        // The service records the sign-out before the audit entry, so an unconfirmed audit still means it happened.
        if (result.error === "audit_unconfirmed") { setMemberNote(`${target === "*" ? "Everyone else was signed out" : `${name} was signed out`}, but the audit entry couldn't be confirmed. Check the audit log.`); return; }
        setRead((prev) => ({ scope, data: prev?.scope === scope ? prev.data : null, error: humanError(result.error, "The sign-out couldn't be made. Try again shortly.") })); return;
      }
      const ended = result.data.desktopSessionsEnded;
      const desktop = `${ended} desktop session${ended === 1 ? "" : "s"} ended`;
      setMemberNote(target === "*"
        ? `Signed everyone else out of this workspace (${desktop}). They stay members and can sign in again.`
        : `Signed ${name} out of this workspace everywhere (${desktop}). They stay a member and can sign in again.`);
    } catch {
      if (activeScope.current === scope) { setSaving(null); setRead((prev) => ({ scope, data: prev?.scope === scope ? prev.data : null, error: "The sign-out couldn't be made. Try again shortly." })); }
    }
  }
  async function cancelInvite(email: string) {
    setPendingCancel(null); setInviteNote(null);
    if (!canManage || savingUserId) return;
    setInviteAction("cancel");
    setSaving({ scope, userId: `invite:${email}` });
    try {
      const result = await desktopClient.cancelWorkspaceInvite(email);
      if (activeScope.current !== scope) return;
      setSaving(null);
      if (!result.ok) { setRead((prev) => ({ scope, data: prev?.scope === scope ? prev.data : null, error: humanError(result.error, "The invitation could not be cancelled. Try again shortly.") })); return; }
      setResentLink((prev) => prev?.email === email ? null : prev);
      setInviteNote(`Cancelled the invitation for ${email}. Every link sent to that address stops working.`);
      load();
    } catch { if (activeScope.current === scope) setSaving(null); }
  }
  const [resentLinkState, setResentLink] = useState<{ scope: typeof scope; email: string; url: string } | null>(null);
  const resentLink = resentLinkState?.scope === scope ? resentLinkState : null;
  const [inviteAction, setInviteAction] = useState<"resend" | "cancel">("resend");
  const busyInvite = savingUserId?.startsWith("invite:") ? savingUserId.slice("invite:".length) : null;
  async function resendInvite(email: string) {
    setPendingCancel(null); setInviteNote(null); setResentLink(null);
    if (!canManage || savingUserId) return;
    setInviteAction("resend");
    setSaving({ scope, userId: `invite:${email}` });
    try {
      const result = await desktopClient.resendWorkspaceInvite(email);
      if (activeScope.current !== scope) return;
      setSaving(null);
      if (!result.ok) { setRead((prev) => ({ scope, data: prev?.scope === scope ? prev.data : null, error: humanError(result.error, "The invitation could not be resent. Try again shortly.") })); return; }
      const expires = new Date(result.data.expiresAt).toLocaleDateString();
      if (result.data.emailed) setInviteNote(`Sent ${email} a fresh invitation link. It expires ${expires}. Earlier links keep working until they expire; cancel to stop all of them.`);
      else if (result.data.inviteUrl) { setResentLink({ scope, email, url: result.data.inviteUrl }); setInviteNote(`Made a fresh link for ${email}, but email isn't set up for this workspace. Copy the link and send it to them. It expires ${expires}.`); }
      load();
    } catch { if (activeScope.current === scope) setSaving(null); }
  }
  const [roleSaved, setRoleSaved] = useState<string | null>(null);
  async function changeRole(userId: string, role: Exclude<WorkspaceMember["role"], "owner">, customRoleId?: string | null) {
    setPendingRole(null); setRoleSaved(null);
    if (!canManage || savingUserId || desktopClient.config !== context || desktopClient.getContextRevision() !== revision) return;
    setSaving({ scope, userId });
    try {
      const who = members?.find((m) => m.userId === userId);
      // A custom role narrows the member's built-in role; picking a built-in role clears any custom role.
      const result = customRoleId
        ? await desktopClient.assignWorkspaceCustomRole(userId, customRoleId)
        : who && who.role === role && who.customRoleId
          ? await desktopClient.assignWorkspaceCustomRole(userId, null)
          : await desktopClient.updateWorkspaceMemberRole(userId, role).then(async (r) => r.ok && who?.customRoleId ? await desktopClient.assignWorkspaceCustomRole(userId, null) : r);
      if (activeScope.current !== scope || desktopClient.config !== context || desktopClient.getContextRevision() !== revision) return;
      setSaving(null);
      // Keep the member list visible; show why the change was refused next to it.
      if (!result.ok) { setRead((prev) => ({ scope, data: prev?.scope === scope ? prev.data : null, error: humanError(result.error, "Workspace role could not be updated. Refresh before trying again.") })); return; }
      setRoleSaved(`Saved: ${who?.displayName || who?.email || "the member"} is now ${customRoleId ? `${customRoleName(customRoleId)} (custom role narrowing ${roleName(role).toLowerCase()})` : roleName(role).toLowerCase()}.`);
      load();
    } catch {
      if (activeScope.current === scope && desktopClient.config === context && desktopClient.getContextRevision() === revision) {
        setSaving(null); setRead({ scope, data: null, error: "Workspace role could not be updated. Refresh before trying again." });
      }
    }
  }

  return <div>
    <SectionHeading title="Members" detail="Give people only the authority they need. Every write, approval, deployment, and emergency bypass is checked by the service." />
    <Notice title={`Your role: ${current?.data?.currentRole ? roleName(current.data.currentRole) : error ? "couldn't check" : "checking…"}`} detail="Permissions are evaluated from current workspace membership on every request. Removing or changing a role takes effect immediately." />
    <PageTabs idPrefix="settings-permissions" label="Members pages" tabs={permissionPages} current={permissionPage} onChange={setPermissionPage} className="studio-settings-page-tabs" />
    <PageTabPanel tabsPrefix="settings-permissions" id="people" current={permissionPage} className="studio-settings-section-panel">
    <button data-help-id="settings.workspace.members-refresh" type="button" onClick={load} disabled={Boolean(savingUserId)} className="btn-secondary mb-4 disabled:opacity-50">Refresh members</button>
    {canManage && ownMember?.acceptedAt && ownMember.updatedAt && <button data-help-id="settings.workspace.members-cockpit" type="button" onClick={() => void manageInCockpit()} disabled={openingBrowser === scope || Boolean(savingUserId)} className="btn-secondary mb-4 ml-2 disabled:opacity-50">{openingBrowser === scope ? "Opening…" : "Invite people (opens browser)"}</button>}
    {canManage && members && members.some((m) => m.activity) && <Keyholders
      members={members.filter((m) => m.acceptedAt).map((m) => ({ id: m.userId, label: m.displayName || m.email, role: m.role, self: m.userId === currentUserId, activity: m.activity ?? "unknown", joinedAt: m.acceptedAt, lastActiveAt: m.lastActiveAt ?? null }))}
      invites={pendingInvites ?? null}
      actionFor={(kind) => kind === "second_admin" ? { onClick: () => void openCockpitPage("/control/members#invite-heading") } : kind === "inactive" || kind === "inactive_power" ? { onClick: () => void openCockpitPage("/control/access?tab=reviews") } : kind === "outside_domains" ? { onClick: () => void openCockpitPage("/control/members#email-domains") } : null} />}
    <Group label="Workspace members">
      {error && <div role="alert"><ActionRow title={members === null ? "Couldn't check members" : "That change didn't go through"} detail={error} action={<button data-help-id="settings.workspace.members-retry" type="button" className="btn-secondary" onClick={load} disabled={Boolean(savingUserId)}>Try again</button>} /></div>}
      {members === null && !error && <ActionRow title="Checking…" detail="Reading who is in this workspace and their roles." action={null} />}
      {members !== null && members.length === 0 && !error && <ActionRow title="No members listed" detail="No workspace members were returned. Refresh members to check again." action={null} />}
      {(members ?? []).map((member) => {
        const isCurrentUser = member.userId === currentUserId;
        const locked = !canManage || member.role === "owner" || isCurrentUser || savingUserId === member.userId;
        return <ActionRow
          key={member.userId}
          title={member.displayName || (isCurrentUser && hideOwnEmail ? maskEmail(member.email) : member.email)}
          detail={`${isCurrentUser && hideOwnEmail ? maskEmail(member.email) : member.email}${isCurrentUser ? " · You" : ""} · ${ROLE_SUMMARIES[member.role]}${member.customRoleId ? ` Custom role: ${customRoleName(member.customRoleId)} (narrows it).` : ""}`}
          action={<div className="flex items-center gap-2">{member.role === "owner"
            ? <span className="rounded-full border border-white/10 px-2.5 py-1 text-[11px] uppercase tracking-wider text-zinc-400">Owner</span>
            : <select data-help-id="settings.workspace.member-role"
                aria-label={`Role for ${member.email}`}
                value={pendingRole?.userId === member.userId ? (pendingRole.customRoleId ? `custom:${pendingRole.customRoleId}` : pendingRole.role) : member.customRoleId ? `custom:${member.customRoleId}` : member.role}
                disabled={locked}
                onChange={(event) => {
                  setRoleSaved(null); setPendingRemoval(null);
                  const value = event.target.value;
                  if (value.startsWith("custom:")) setPendingRole({ userId: member.userId, role: member.role as Exclude<WorkspaceMember["role"], "owner">, customRoleId: value.slice("custom:".length) });
                  else setPendingRole({ userId: member.userId, role: value as Exclude<WorkspaceMember["role"], "owner"> });
                }}
                className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-zinc-200 disabled:opacity-50"
              >
                <optgroup label="Built-in roles">
                  {ROLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </optgroup>
                {customRoles.length > 0 && <optgroup label={CUSTOM_ROLE_BASES.has(member.role) ? `Custom roles (narrow ${roleName(member.role).toLowerCase()})` : "Custom roles (not for admins)"}>
                  {customRoles.map((r) => <option key={r.id} value={`custom:${r.id}`} disabled={!CUSTOM_ROLE_BASES.has(member.role)}>{r.name}</option>)}
                </optgroup>}
              </select>}
            {canManage && !isCurrentUser && (member.role !== "owner" || iAmOwner) && <button data-help-id="settings.workspace.member-sign-out" type="button" aria-label={`Sign ${member.email} out everywhere`} disabled={Boolean(savingUserId)} onClick={() => { setPendingRole(null); setPendingRemoval(null); setMemberNote(null); setPendingSignOut(member.userId); }} className="btn-secondary btn-sm">{savingUserId === `signout:${member.userId}` ? "Signing out…" : "Sign out everywhere"}</button>}
            {canManage && member.role !== "owner" && !isCurrentUser && <button data-help-id="settings.workspace.member-remove" type="button" aria-label={`Remove ${member.email} from workspace`} disabled={Boolean(savingUserId)} onClick={() => { setPendingRole(null); setPendingSignOut(null); setMemberNote(null); setPendingRemoval(member.userId); }} className="btn-secondary btn-sm btn-danger">Remove from workspace</button>}
          </div>}
        />;
      })}
      {pendingRole && (() => {
        const who = members?.find((m) => m.userId === pendingRole.userId);
        if (!who) return null;
        return <div role="group" aria-label="Confirm role change" className="flex flex-wrap items-center gap-2 px-4 py-3 text-[12px] text-zinc-200">
          <span>Change {who.displayName || who.email} from {who.customRoleId ? `${customRoleName(who.customRoleId)} (custom)` : roleName(who.role).toLowerCase()} to {pendingRole.customRoleId ? `${customRoleName(pendingRole.customRoleId)} (custom role narrowing ${roleName(pendingRole.role).toLowerCase()})` : roleName(pendingRole.role).toLowerCase()}? This takes effect on their next action.</span>
          <button type="button" onClick={() => void changeRole(pendingRole.userId, pendingRole.role, pendingRole.customRoleId)} disabled={Boolean(savingUserId)} className="btn-secondary btn-sm">Change role</button>
          <button type="button" onClick={() => setPendingRole(null)} className="px-2.5 py-1 text-[12px] text-zinc-400">Cancel</button>
        </div>;
      })()}
      {pendingSignOut && (() => {
        const who = pendingSignOut === "*" ? null : members?.find((m) => m.userId === pendingSignOut);
        if (pendingSignOut !== "*" && !who) return null;
        return <div role="alertdialog" aria-label="Confirm sign-out" className="flex flex-wrap items-center gap-2 px-4 py-3 text-[12px] text-zinc-200">
          <span>{who
            ? `Sign ${who.displayName || who.email} out of this workspace everywhere? Every browser where they're signed in stops at their next click, and their paired desktop apps are disconnected now. They stay a member and can sign in again. Owners and admins get a security alert.`
            : "Sign everyone except you out of this workspace? Every browser stops at the next click and every paired desktop app except yours is disconnected now. Everyone stays a member and can sign in again. Use this for a suspected breach."}</span>
          <button type="button" onClick={() => void signOutMember(pendingSignOut)} disabled={Boolean(savingUserId)} className="btn-secondary btn-sm btn-danger">{who ? "Sign out everywhere" : "Sign everyone else out"}</button>
          <button type="button" onClick={() => setPendingSignOut(null)} className="px-2.5 py-1 text-[12px] text-zinc-400">Cancel</button>
        </div>;
      })()}
      {pendingRemoval && (() => {
        const who = members?.find((m) => m.userId === pendingRemoval);
        if (!who) return null;
        return <div role="alertdialog" aria-label="Confirm removal" className="flex flex-wrap items-center gap-2 px-4 py-3 text-[12px] text-zinc-200">
          <span>Remove {who.displayName || who.email} from this workspace? They lose access immediately, API keys they made are revoked, and earlier invites for their email stop working. To bring them back, invite them again.</span>
          <button type="button" onClick={() => void removeMember(pendingRemoval)} disabled={Boolean(savingUserId)} className="btn-secondary btn-sm btn-danger">Remove</button>
          <button type="button" onClick={() => setPendingRemoval(null)} className="px-2.5 py-1 text-[12px] text-zinc-400">Cancel</button>
        </div>;
      })()}
      {roleSaved && <p role="status" className="px-4 py-2 text-[12px] text-zinc-300">{roleSaved}</p>}
      {memberNote && <p role="status" className="px-4 py-2 text-[12px] text-zinc-300">{memberNote}</p>}
      {canManage && <p className="px-4 py-2 text-[12px] text-zinc-500">Owners can't be removed or changed here, and you can't remove yourself, so a workspace always keeps its owner.</p>}
      {canManage && iAmOwner && (members?.length ?? 0) > 1 && <ActionRow title="Sign everyone else out" detail="For a suspected breach: ends every session in this workspace except yours. Nobody loses their membership." action={<button data-help-id="settings.workspace.sign-out-everyone" type="button" disabled={Boolean(savingUserId)} onClick={() => { setPendingRole(null); setPendingRemoval(null); setMemberNote(null); setPendingSignOut("*"); }} className="btn-secondary btn-sm btn-danger">{savingUserId === "signout:*" ? "Signing out…" : "Sign everyone else out"}</button>} />}
    </Group>
    {canManage && <Group label="Pending invitations">
      {pendingInvites === null && <ActionRow title="Invitations couldn't be read" detail="Refresh members to try again." action={null} />}
      {pendingInvites !== undefined && pendingInvites !== null && pendingInvites.length === 0 && <ActionRow title="No pending invitations" detail="Invitations appear here until they're accepted, cancelled or expire after 7 days." action={null} />}
      {(pendingInvites ?? []).map((invite) => { const expiry = inviteExpiryLabel(new Date(invite.expiresAt), new Date()); return <ActionRow key={invite.email} title={invite.email}
        detail={`Invited as ${roleName(invite.role).toLowerCase()} · ${inviteSentLabel(new Date(invite.sentAt), new Date())} · link ${expiry.text}.${expiry.soon ? " Resend to give them another 7 days." : ""}`}
        action={busyInvite === invite.email
          ? <span role="status" className="text-[12px] text-zinc-400">{inviteAction === "resend" ? "Resending…" : "Cancelling…"}</span>
          : pendingCancel === invite.email
          ? <div role="group" aria-label={`Confirm cancelling the invitation for ${invite.email}`} className="flex items-center gap-2"><span className="text-[12px] text-zinc-400">Every link to this address stops working.</span><button type="button" disabled={Boolean(savingUserId)} onClick={() => void cancelInvite(invite.email)} className="rounded-md border border-rose-500/40 px-2.5 py-1 text-[12px] text-rose-200">Cancel invitation</button><button type="button" onClick={() => setPendingCancel(null)} className="px-2.5 py-1 text-[12px] text-zinc-400">Keep</button></div>
          : <div className="flex items-center gap-2"><button data-help-id="settings.workspace.invite-resend" type="button" aria-label={`Resend invitation to ${invite.email}`} disabled={Boolean(savingUserId)} onClick={() => void resendInvite(invite.email)} className="btn-secondary disabled:opacity-50">Resend</button><button data-help-id="settings.workspace.invite-cancel" type="button" aria-label={`Cancel invitation for ${invite.email}`} disabled={Boolean(savingUserId)} onClick={() => setPendingCancel(invite.email)} className="btn-secondary disabled:opacity-50">Cancel</button></div>} />; })}
      {resentLink && <ActionRow title={`Fresh link for ${resentLink.email}`} detail={resentLink.url} action={<button type="button" onClick={() => void navigator.clipboard.writeText(resentLink.url).then(() => setInviteNote(`Copied the link for ${resentLink.email}.`), () => undefined)} className="btn-secondary">Copy link</button>} />}
      {inviteNote && <p role="status" className="px-4 py-2 text-[12px] text-zinc-300">{inviteNote}</p>}
    </Group>}
    </PageTabPanel>
    <PageTabPanel tabsPrefix="settings-permissions" id="roles" current={permissionPage} className="studio-settings-section-panel">
    <Group label="Role templates">
      {ROLE_TEMPLATES.map((t) => <ActionRow key={t.id} title={`${t.label} · ${t.roleLabel} role`}
        detail={`${t.summary} Can: ${t.can.join("; ")}. Cannot: ${t.cannot.join("; ")}.${t.nextStep ? ` ${t.nextStep}` : ""}`}
        action={null} />)}
      <p className="px-4 py-2 text-[12px] text-zinc-500">A template picks a built-in role and adds no extra power. Choose the role in a member's row on People, or invite people in the browser with the template preselected. Every role is free.</p>
    </Group>
    <Group label="Authority model">
      <ActionRow title="Read" detail="Workspace and repository context without changes." action={<span className="text-xs text-zinc-500">All accepted roles</span>} />
      <ActionRow title="Write" detail="Branch, commit, and pull-request actions. Protected by repository scope and approvals." action={<span className="text-xs text-zinc-500">Operator, Admin, Owner</span>} />
      <ActionRow title="Execute" detail="Deploy an already governed commit to its selected environment target." action={<span className="text-xs text-zinc-500">Operator, Admin, Owner</span>} />
      <ActionRow title="Production bypass" detail="Emergency-only direct production execution with a mandatory reason and permanent audit record." action={<span className="text-xs text-amber-300">Admin, Owner</span>} />
    </Group>
    </PageTabPanel>
  </div>;
}

/** Shown under a model: the maker for gateway models ("Anthropic · via V19 model gateway"), never a raw provider code. */
const GATEWAY_VENDOR_LABELS: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic", google: "Google", meta: "Meta", mistral: "Mistral", xai: "xAI", deepseek: "DeepSeek", alibaba: "Alibaba", amazon: "Amazon", cohere: "Cohere", perplexity: "Perplexity", moonshotai: "Moonshot AI", zai: "Z.ai", vercel: "Vercel", inception: "Inception", morph: "Morph" };
export function modelProviderLabel(provider: string, modelId: string): string {
  if (provider === "vercel_gateway") {
    const vendor = /^([a-z0-9-]+)\//i.exec(modelId)?.[1]?.toLowerCase();
    const name = vendor ? GATEWAY_VENDOR_LABELS[vendor] ?? vendor.charAt(0).toUpperCase() + vendor.slice(1) : undefined;
    return name ? `${name} · via V19 model gateway` : "V19 model gateway";
  }
  return PROVIDER_LABELS[provider] ?? sentenceCase(provider);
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

function ModelsSection({ canAdminister = true }: { canAdminister?: boolean }) {
  const [installationMode, setInstallationMode] = useState<string | undefined>(undefined);
  const [providers, setProviders] = useState<ProviderModels[] | null>(null);
  const [policy, setPolicy] = useState<ModelPolicy | null>(null);
  const [query, setQuery] = useState("");
  const [approvedOnly, setApprovedOnly] = useState(false);
  const [catalogPage, setCatalogPage] = useState(0);
  const [savingModel, setSavingModel] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** "load": the catalog couldn't be read (nothing to show). "save": a change didn't go through (the list stays). */
  const [errorKind, setErrorKind] = useState<"load" | "save">("load");
  const [attempt, setAttempt] = useState(0);
  const policyContext = useRef<typeof desktopClient.config | null>(null);

  useEffect(() => {
    let cancelled = false;
    policyContext.current = null;
    setSavingModel(null);
    setLoadError(null);
    setErrorKind("load");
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
              : "The service didn't answer. Your model settings are unchanged.",
          );
        }
      })
      .catch(() => {
        if (!cancelled && context === desktopClient.config) setLoadError("The service didn't answer. Your model settings are unchanged.");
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
      return (!approvedOnly || Boolean(policy && isModelApproved(policy, model.provider, model.id))) && (!needle || `${model.label} ${model.id} ${modelProviderLabel(model.provider, model.id)}`.toLowerCase().includes(needle));
    });
  }, [providers, query, policy, approvedOnly]);

  const safeCatalogPage = Math.min(catalogPage, Math.max(0, Math.ceil(rows.length / 50) - 1));
  const catalogOffset = safeCatalogPage * 50;
  const gatewayCatalog = providers?.find(provider => provider.provider === "vercel_gateway")?.models.map(model => model.id) ?? [];
  const gatewayApprovals = policy?.gatewaySelection?.approvedModelIds ?? (policy?.enabled && policy.allowedProviders.includes("vercel_gateway") && policy.modelSelections.vercel_gateway ? [policy.modelSelections.vercel_gateway] : []);
  const catalogCount = (providers ?? []).reduce((total, provider) => total + provider.models.length, 0);
  const approvedCount = policy ? (providers ?? []).reduce((total, provider) => total + provider.models.filter(model => isModelApproved(policy, provider.provider, model.id)).length, 0) : 0;
  const unavailableApprovalCount = gatewayApprovals.filter(id => isConcreteGatewayModelId(id) && !gatewayCatalog.includes(id)).length;
  async function removeUnavailable() {
    if (!policy || savingModel || providers === null || loadError !== null) return;
    const nextPolicy = removeUnavailableGatewayApprovals(policy, gatewayCatalog);
    if (nextPolicy) await saveModelPolicy(nextPolicy, "vercel_gateway:remove-unavailable");
  }

  async function toggleModel(provider: string, modelId: string) {
    if (!policy || savingModel) return;
    const nextPolicy = toggleApprovedModel(policy, provider, modelId);
    if (!nextPolicy) { setErrorKind("save"); setLoadError("Approve up to 32 concrete Gateway models. Your previous policy is unchanged."); return; }
    await saveModelPolicy(nextPolicy, `${provider}:${modelId}`);
  }
  async function makeDefault(modelId: string) {
    if (!policy || savingModel) return;
    const nextPolicy = setApprovedGatewayDefault(policy, modelId);
    if (nextPolicy) await saveModelPolicy(nextPolicy, `vercel_gateway:${modelId}`);
  }
  async function saveModelPolicy(nextPolicy: ModelPolicy, key: string) {
    const context = policyContext.current;
    const clearStalePolicy = () => { policyContext.current = null; setPolicy(null); setProviders([]); setSavingModel(null); setErrorKind("load"); setLoadError("Your workspace changed. Check the models again before changing them."); };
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
        else { setErrorKind("save"); setLoadError("The service returned an unsupported model configuration. Your previous selection is unchanged."); }
      } else {
        setErrorKind("save");
        setLoadError(result.error === "workspace_admin_required" ? "Only a workspace owner or admin can change which models the Agent may use." : plainError(result.error, "The change didn't go through. Your previous selection is unchanged."));
      }
    } catch {
      if (context !== desktopClient.config || policyContext.current !== context) {
        if (policyContext.current === context) clearStalePolicy();
        return;
      }
      setErrorKind("save");
      setLoadError("The change didn't go through. Your previous selection is unchanged.");
    } finally {
      if (policyContext.current === context) setSavingModel(null);
    }
  }

  return <div>
    <SectionHeading title="Models" detail="Choose which models the Agent may use in this workspace. Turning a model on or off takes effect right away for everyone." />
    {!canAdminister && <p role="note" className="mt-4 rounded-md border border-white/10 px-3 py-2 text-[12px] text-zinc-300">You can see which models are approved. Only workspace owners and admins can turn models on or off or change the default.</p>}
    <div className="mt-6 overflow-hidden rounded-xl border border-white/[0.07] bg-white/2">
      <div className="border-b border-white/6 p-4">
        <label htmlFor="model-search" className="sr-only">Search models</label>
        <input data-help-id="settings.workspace.model-search" id="model-search" maxLength={200} value={query} onChange={(event) => { setQuery(event.target.value); setCatalogPage(0); }} placeholder="Search models by name or ID" className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2.5 text-sm text-zinc-100 outline-hidden placeholder:text-zinc-400 focus:border-white/25" />
        <div className="mt-3 flex gap-2" role="group" aria-label="Model catalog filters">{[false, true].map(approved => <button data-help-id="settings.workspace.model-filter" key={String(approved)} type="button" aria-pressed={approvedOnly === approved} aria-label={approved ? "Approved models" : "All models"} onClick={() => { setApprovedOnly(approved); setCatalogPage(0); }} className={`rounded-md px-2.5 py-1.5 text-[12px] ${approvedOnly === approved ? "bg-white/10 text-zinc-200" : "text-zinc-500 hover:text-zinc-300"}`}>{approved ? "Approved" : "All models"}{providers !== null && <span className="ml-1.5 tabular-nums text-zinc-500">{approved ? approvedCount : catalogCount}</span>}</button>)}</div>
        <p className="mt-2 text-[12px] text-zinc-400">{installationMode === "offline" ? "The deployment operator manages the local server and token cap. Choose one accepted model; missing or expired verification blocks calls. No cloud fallback." : "Gateway supports up to 32 approved models. Agent chat starts with the workspace default; choose another approved model in the composer. Search a model name or catalog ID, including Grok. Other providers retain one active model."}</p>
      </div>
      {canAdminister && installationMode === "offline" && policy?.enabled && <div className="flex justify-end border-b border-white/6 px-4 py-3"><button data-help-id="settings.workspace.model-disable-workspace-ai" type="button" disabled={Boolean(savingModel)} onClick={() => void saveModelPolicy({enabled:false,allowedProviders:[],modelSelections:{},fallbackOrder:[]}, "customer_hosted:disable")} className="text-xs text-zinc-300 underline underline-offset-2 disabled:opacity-45">Disable workspace AI</button></div>}
      {canAdminister && providers !== null && loadError === null && unavailableApprovalCount > 0 && <div className="flex items-center justify-between gap-3 border-b border-white/6 p-4 text-xs text-zinc-400"><p>{unavailableApprovalCount} approved Gateway model{unavailableApprovalCount === 1 ? " is" : "s are"} unavailable in the current catalog.</p><button data-help-id="settings.workspace.model-remove-unavailable" type="button" disabled={Boolean(savingModel)} onClick={() => void removeUnavailable()} className="shrink-0 text-zinc-200 underline disabled:opacity-40">Remove unavailable approvals</button></div>}
      {providers === null && loadError === null && <p role="status" className="craft-loading p-4">Checking which models are available…</p>}
      {loadError !== null && <div role="alert" className="border-b border-white/6 px-4"><ActionRow title={errorKind === "save" ? "That change didn't go through" : "Couldn't check models"} detail={loadError} action={<button data-help-id="settings.workspace.model-retry" type="button" className="btn-secondary shrink-0" onClick={() => setAttempt((current) => current + 1)}>Try again</button>} /></div>}
      {providers !== null && loadError === null && rows.length === 0 && <p className="p-4 text-sm text-zinc-500">{providers.every((provider) => provider.models.length === 0) ? installationMode === "offline" ? "No accepted local models are available. Ask the deployment operator to review verification and the workspace token budget." : "No AI model is available on this service yet." : "No configured model matches this search."}</p>}
      {rows.slice(catalogOffset, catalogOffset + 50).map((model) => {
        const enabled = Boolean(policy && isModelApproved(policy, model.provider, model.id));
        const gatewayDefault = model.provider === "vercel_gateway" && policy?.enabled && policy.modelSelections.vercel_gateway === model.id;
        const key = `${model.provider}:${model.id}`;
        return <div key={key} className="flex items-center justify-between gap-4 border-b border-white/5.5 px-4 py-3 last:border-b-0">
          <div className="min-w-0"><p className="text-sm text-zinc-200">{model.label}{gatewayDefault && <span className="ml-2 text-[12px] text-zinc-300">Workspace default</span>}</p><p className="mt-0.5 text-[12px] text-zinc-400">{modelProviderLabel(model.provider, model.id)} · {model.provider === "customer_hosted" ? "Operator-reviewed limits" : model.managed ? "Service-managed legacy route" : model.tier}</p></div>
          <div className="flex shrink-0 items-center gap-3">
            {canAdminister && model.provider === "vercel_gateway" && model.available && enabled && !gatewayDefault && <button data-help-id="settings.workspace.model-make-default" type="button" aria-label={`Make ${model.label} workspace default`} disabled={Boolean(savingModel)} onClick={() => void makeDefault(model.id)} className="text-xs text-zinc-300 underline underline-offset-2 disabled:opacity-45">Make default</button>}
          <button data-help-id="settings.workspace.model-approval-toggle" type="button" role="switch" aria-checked={enabled} aria-label={model.available || model.managed ? `${enabled ? "Disable" : "Enable"} ${model.label}` : `Remove unavailable approval ${model.id}`} disabled={!canAdminister || !policy || Boolean(savingModel) || model.provider === "vercel_gateway" && !isConcreteGatewayModelId(model.id) && !enabled} onClick={() => void toggleModel(model.provider, model.id)} className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-45 ${enabled ? "bg-emerald-500" : "bg-zinc-700"}`}>
            <span aria-hidden className={`absolute left-0 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${enabled ? "translate-x-5" : "translate-x-0.5"}`} />
          </button>
          </div>
        </div>;
      })}
      {rows.length > 50 && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/6 px-4 py-3 text-xs text-zinc-400">
        <p role="status">Showing {catalogOffset + 1}–{Math.min(catalogOffset + 50, rows.length)} of {rows.length} models. Search includes the full catalog.</p>
        <div className="flex gap-3">
          <button data-help-id="settings.workspace.model-previous" type="button" disabled={safeCatalogPage === 0} onClick={() => setCatalogPage(safeCatalogPage - 1)} className="btn-secondary btn-sm disabled:opacity-40">Previous models</button>
          <button data-help-id="settings.workspace.model-next" type="button" disabled={catalogOffset + 50 >= rows.length} onClick={() => setCatalogPage(safeCatalogPage + 1)} className="btn-secondary btn-sm disabled:opacity-40">Next models</button>
        </div>
      </div>}
    </div>
    {installationMode !== "offline" && policy?.enabled && <LocalV19AiPanel />}
    <p className="mt-4 text-[12px] leading-5 text-zinc-400">Removing the Gateway default promotes the first remaining approval; removing its last approval disables Gateway. Credentials remain server-managed and never reach this device. Write actions remain approval-gated regardless of model choice.</p>
  </div>;
}

function GitSection() {
  return <div>
    <SectionHeading title="Git & PRs" detail="Register the repositories that deploy rules apply to. Clone a repository from Repositories; the Agent opens pull requests for you." />
    <RepositoriesPanel />
    <p className="text-[12px] text-zinc-400">Deploy rules (which branches may deploy and what they need first) now live with each environment: Settings → Environments → Configure.</p>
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


/** What this person's current role lets them do in the environment and deploy screens. The server still decides. */
export { authorityFor, BlockingChecksNote, DatabaseChangesNote, SbomChangeNote } from "../components/deploy/deployShared";
export { RollbackCard } from "../components/deploy/EnvironmentDeployPanel";
const WorkspaceAuthority = createContext<{ canAdminister: boolean; canDeploy: boolean; role?: string }>({ canAdminister: true, canDeploy: true });
const ADMIN_ONLY = "Only workspace owners and admins can change this.";
function RoleLimitsNotice({ identity }: { identity: VerifiedDesktopIdentity }) {
  const a = authorityFor(identity);
  if (a.canAdminister) return null;
  const role = identity.role ? roleName(identity.role).toLowerCase() : "member";
  return <p role="note" className="mb-4 rounded-md border border-white/10 px-3 py-2 text-[12px] text-zinc-300">You're signed in as {role}. You can see environments{a.canDeploy ? " and deploy to them" : ""}. Only owners and admins can change environments, approvals, tags or change windows{a.canDeploy ? "" : ", and your role can't deploy"}.</p>;
}

function EnvironmentsSection({ identity, onOpenDeployments }: { identity: VerifiedDesktopIdentity; onOpenDeployments?: () => void }) {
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
      <StartDeploymentsHint onOpenDeployments={onOpenDeployments} />
      <div className="mb-4" />
      <RuleCover revision={environments} canAdd={authority.canAdminister} onOpenEnvironment={(id) => { setExpandedId(id); requestAnimationFrame(() => document.getElementById(`settings-environment-${id}`)?.scrollIntoView({ block: "start" })); }} />
      <Group label="Workspace environments">
        {environments === null && loadError === null && <ActionRow title="Loading…" detail="Checking your workspace's configured environments." action={null} />}
        {loadError !== null && <div role="alert"><ActionRow
          title={environments === null ? "Couldn't load environments" : "Couldn't refresh environments"}
          detail={environments === null ? `${loadError} Nothing is assumed about them.` : `${loadError} Showing the list as last loaded.`}
          action={<button data-help-id="settings.workspace.environments-retry" type="button" onClick={load} className="btn-secondary">Try again</button>}
        /></div>}
        {environments !== null && environments.length === 0 && (
          <ActionRow
            title="No environments yet"
            detail="Create the standard development, staging and production set, or add one manually below."
            action={
              <button data-help-id="settings.workspace.environments-create-standard-empty" type="button" onClick={() => void createStandardSet()} disabled={creating || !authority.canAdminister} title={authority.canAdminister ? undefined : ADMIN_ONLY} className="btn-primary btn-sm">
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
              <button data-help-id="settings.workspace.environments-create-standard-missing" type="button" onClick={() => void createStandardSet()} disabled={creating || !authority.canAdminister} title={authority.canAdminister ? undefined : ADMIN_ONLY} className="btn-primary btn-sm">
                {creating ? "Creating…" : "Add missing"}
              </button>
            }
          />
        )}
        {createError && <div role="alert"><ActionRow title="Couldn't create the environments" detail={createError} action={<button type="button" className="btn-secondary" disabled={creating || !authority.canAdminister} onClick={() => void createStandardSet()}>Try again</button>} /></div>}
        {(environments ?? []).map((env, index, all) => (
          <div key={env.id} id={`settings-environment-${env.id}`} className="settings-environment-item scroll-mt-4 border-b border-white/4.5 last:border-b-0" data-open={expandedId === env.id || undefined} data-last-odd={index === all.length - 1 && all.length % 2 === 1 ? "" : undefined}>
            <ActionRow
              title={`${env.name} (${env.tier})${activeFreezeLabel(env.changeWindowRule ?? null, new Date()) ? ` · ${activeFreezeLabel(env.changeWindowRule ?? null, new Date())}` : ""}`}
              detail={`slug: ${env.slug}${env.archivedTenant ? ` · archived tenant ${env.archivedTenant}: no new deployments` : ""}${env.hasApprovalPolicy ? " · approval policy attached" : ""}${env.tags?.length ? ` · ${env.tags.join(" ")}` : ""}`}
              action={
                <button data-help-id="settings.workspace.environment-target-toggle" type="button" onClick={() => setExpandedId(expandedId === env.id ? null : env.id)} className="btn-secondary btn-sm">
                  {expandedId === env.id ? "Hide" : "Configure"}
                </button>
              }
            />
            {expandedId === env.id && <EnvironmentApprovalsEditor environment={env} onSaved={load} />}
            {expandedId === env.id && <EnvironmentTagsEditor environment={env} onSaved={load} />}
            {expandedId === env.id && <EnvironmentConfigurationPanel environmentId={env.id} />}
            {expandedId === env.id && <EnvironmentChangeWindowEditor environment={env} onSaved={load} />}
            {expandedId === env.id && <BranchPoliciesPanel fixedEnvironmentId={env.id} />}
            {expandedId === env.id && <DeploymentTargetPanel environment={env} environments={environments ?? []} onOpenDeployments={onOpenDeployments} />}
          </div>
        ))}
      </Group>
      <NewEnvironmentForm onCreated={load} environmentCount={environments?.length ?? 0} />
    </div>
    </WorkspaceAuthority.Provider>
  );
}


/** How many owners or admins other than the deployer must approve releases to this environment. */
export function EnvironmentApprovalsEditor({ environment, onSaved }: { environment: EnvironmentListItem; onSaved: () => void }) {
  const authority = useContext(WorkspaceAuthority);
  const [current, setCurrent] = useState<{ level: number; approversShort: number } | null>(null);
  const [state, setState] = useState<{ kind: "idle" | "busy" | "saved" } | { kind: "error"; message: string }>({ kind: "idle" });
  // "Needs N more owners or admins" counts the current members, so read it again when you come back
  // (someone may have joined meanwhile) or press Check again; it never keeps an old count.
  const [readCount, setReadCount] = useState(0);
  useEffect(() => {
    let live = true;
    void desktopClient.getEnvironmentApprovals(environment.id).then((r) => { if (live) { if (r.ok) setCurrent(r.data); else setState({ kind: "error", message: humanError(r.error, "Approval rules couldn't be loaded.") }); } }, () => undefined);
    return () => { live = false; };
  }, [environment.id, readCount]);
  useEffect(() => { const onFocus = () => setReadCount((n) => n + 1); window.addEventListener("focus", onFocus); return () => window.removeEventListener("focus", onFocus); }, []);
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
      {current && current.approversShort > 0 && <p className="mt-1 text-amber-300">This rule needs {current.approversShort} more owner{current.approversShort === 1 ? "" : "s"} or admin{current.approversShort === 1 ? "" : "s"} in the workspace before anyone can deploy here. Make an existing member an admin in Settings → Members, or invite someone there with Invite people. <button type="button" onClick={() => setReadCount((n) => n + 1)} className="underline underline-offset-2">Check again</button></p>}
      <p aria-live="polite" className={state.kind === "error" ? "mt-1 text-amber-300" : "mt-1 text-zinc-500"}>{state.kind === "saved" ? "Saved." : state.kind === "error" ? state.message : ""}</p>
    </div>);
}

/**
 * Edit key:value tags (tenant:acme, region:eu, ring:1). Saved with a compare-and-set on the tags shown.
 * V19 Code merge rule tags (`merge:…`) aren't shown: they're set in cockpit Integrations → V19 Code and kept as they are.
 */
export function EnvironmentTagsEditor({ environment, onSaved }: { environment: EnvironmentListItem; onSaved: () => void }) {
  const authority = useContext(WorkspaceAuthority);
  const [text, setText] = useState(plainTags(environment.tags ?? []).join(" "));
  const [state, setState] = useState<{ kind: "idle" | "busy" | "saved" } | { kind: "error"; message: string }>({ kind: "idle" });
  const proposed = splitTagText(text);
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
        <button data-help-id="settings.workspace.environment-tags-save" type="button" disabled={!normalized.ok || state.kind === "busy" || !authority.canAdminister} title={authority.canAdminister ? undefined : ADMIN_ONLY} onClick={() => void save()} className="btn-primary btn-sm">{state.kind === "busy" ? "Saving…" : "Save tags"}</button>
        <span aria-live="polite" className={state.kind === "error" ? "text-amber-300" : "text-zinc-400"}>{state.kind === "saved" ? "Saved." : state.kind === "error" ? state.message : ""}</span>
      </div>
    </div>);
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
    const justification = checkFreezeEndJustification(endWhy, freezeReason);
    if (!justification.ok) { setEndState({ kind: "error", message: justification.message }); return; }
    setEndState({ kind: "busy" });
    const r = await desktopClient.endDeploymentFreeze(freezeReason, justification.why).catch(() => ({ ok: false as const, error: "unavailable" }));
    if (r.ok) { setEndState({ kind: "done", message: `Freeze "${freezeReason}" ended for ${r.data.environments.join(", ")}.${r.data.auditRecorded ? " Your reason is in the audit log." : " The audit record couldn't be written; note this in your incident record."}` }); setEndWhy(""); setTick(Date.now() + 2_000); onSaved(); return; }
    setEndState({ kind: "error", message: r.error === "owner_required_to_end_long_freeze" ? "This freeze lasts more than a day, so only a workspace owner can end it early." : r.error === "no_matching_freeze" ? "That freeze has already ended or changed. Reload the list." : r.error === "desktop_session_required" ? "Only owners and admins can end a freeze." : r.error === "freeze_end_reason_repeats_freeze" ? "Give a new reason for ending the freeze, not the reason it was started with." : humanError(r.error, "The freeze couldn't be ended. Try again.") });
  }
  return (
    <div className="mx-4 mb-3 rounded-lg border border-white/8 bg-white/[0.02] p-3 text-[12px]">
      <p className="text-zinc-300">Change window</p>
      <p className="mt-1 text-zinc-400" aria-live="polite">{windowStatusText(environment.changeWindowRule ?? null, now)}</p>
      {activeFreezeReasons.length > 0 && (
        <div className="mt-2 rounded-md border border-white/10 bg-white/4 p-2">
          <label className="block text-zinc-300">Why end this freeze early? (a new reason, at least {FREEZE_END_WHY_MIN_LENGTH} characters, recorded in the audit log)
            <input data-help-id="settings.workspace.freeze-end-reason" value={endWhy} onChange={(e) => { setEndWhy(e.target.value); setEndState({ kind: "idle" }); }} maxLength={FREEZE_END_WHY_MAX_LENGTH} className="mt-1 w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200" />
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            {activeFreezeReasons.map((reason) => <button key={reason} data-help-id="settings.workspace.freeze-end" type="button" disabled={endState.kind === "busy" || !checkFreezeEndJustification(endWhy, reason).ok} onClick={() => void endFreeze(reason)} className="btn-secondary btn-sm">{activeFreezeReasons.length > 1 ? `End freeze "${reason}" early` : "End freeze early"}</button>)}
          </div>
          <p className="mt-1 text-[12px] text-zinc-500">Ends this freeze on every environment it covers. A freeze longer than a day needs an owner.</p>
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
      {liftedFreezes.length > 0 && <ul className="mt-1 space-y-0.5 text-[12px] text-zinc-400">{liftedFreezes.map((l) => <li key={`${l.occurrenceStartUtc}|${l.reason}`}>Ended early: "{l.reason}" (from {formatInRuleZone(l.occurrenceStartUtc, zone)}) ended at {formatInRuleZone(l.endedAtUtc, zone)}.</li>)}</ul>}
      <label className="mt-2 block text-zinc-400">Weekly freezes (one per line: days start-end: reason, in that time zone; days can be Sat,Sun or a range like Mon-Fri; 24:00 or 23:59 ends at midnight)
        <textarea data-help-id="settings.workspace.change-window-weekly-freezes" value={form.recurringText ?? ""} onChange={(e) => update({ recurringText: e.target.value })} rows={2} placeholder="Fri 16:00-24:00: No Friday deploys&#10;Sat-Sun 00:00-24:00: Weekend freeze" spellCheck={false} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
      </label>
      {!candidate.ok && <p className="mt-1 text-amber-300">{plainError(candidate.error)}</p>}
      <div className="mt-2 flex items-center gap-3">
        <button data-help-id="settings.workspace.change-window-save" type="button" disabled={!candidate.ok || state.kind === "busy" || !authority.canAdminister} title={authority.canAdminister ? undefined : ADMIN_ONLY} onClick={() => void save()} className="btn-primary btn-sm">{state.kind === "busy" ? "Saving…" : "Save change window"}</button>
        <span aria-live="polite" className={state.kind === "error" ? "text-amber-300" : "text-zinc-400"}>{state.kind === "saved" ? "Saved." : state.kind === "error" ? state.message : ""}</span>
      </div>
      <p className="mt-2 text-[12px] text-zinc-500">Deployments to this environment are refused outside the window and during a freeze. A production emergency bypass, which is audited, still works.</p>
    </div>);
}


function NewEnvironmentForm({ onCreated, environmentCount = 0 }: { onCreated: () => void; environmentCount?: number }) {
  const authority = useContext(WorkspaceAuthority);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [tier, setTier] = useState("dev");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  // The slug follows the display name until the person types their own.
  const [slugTouched, setSlugTouched] = useState(false);
  // The tier follows what the name says ("EU Production" → prod) until the person picks one.
  const [tierTouched, setTierTouched] = useState(false);
  // An old failure no longer applies once environments change elsewhere (for example the one-click setup).
  useEffect(() => { setError(null); }, [environmentCount]);

  const slugProblem = environmentSlugProblem(slug);
  async function submit() {
    setBusy(true); setError(null); setCreated(null);
    try {
      const result = await desktopClient.createEnvironment({ slug, name, tier });
      if (!result.ok) { setError(plainError(result.error)); return; }
      // The service answers an existing slug with the existing environment instead of an error.
      if (!result.data.created) { setError(`An environment with the slug ${result.data.slug} already exists (${result.data.name}). Nothing was changed; choose another slug.`); return; }
      setCreated(`${result.data.name} (${result.data.slug}) was created and is in the list above.`);
      setSlug(""); setName(""); setSlugTouched(false); setTier("dev"); setTierTouched(false);
      onCreated();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group label="New environment">
      <div className="px-4 py-3 space-y-3">
        <div className="grid grid-cols-3 gap-3">
          <LabeledInput label="Display name" placeholder="Staging" value={name} onChange={(v) => { setName(v); setError(null); setCreated(null); if (!slugTouched) setSlug(slugFromName(v)); if (!tierTouched) setTier(tierFromName(v) ?? "dev"); }} />
          <LabeledInput label="Slug" placeholder="staging" value={slug} onChange={(v) => { setSlug(v); setSlugTouched(v !== ""); setError(null); setCreated(null); }} />
          <label className="block">
            <span className="mb-1 block text-[12px] text-zinc-500">Tier</span>
            <select data-help-id="settings.workspace.environment-tier" value={tier} onChange={(event) => { setTier(event.target.value); setTierTouched(true); }} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              {ENVIRONMENT_TIER_CHOICES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
        </div>
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.environment-create" type="button" onClick={() => void submit()} disabled={!authority.canAdminister || busy || !slug || !name || Boolean(slugProblem)} className="btn-primary">
            {busy ? "Creating…" : "Create environment"}
          </button>
          {created && <p role="status" className="flex items-center gap-2 text-[12px] text-zinc-300"><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[color:var(--status-green)]" />{created}</p>}
        </div>
        {slugProblem && !error && <p className="flex items-center gap-2 text-[12px] text-zinc-300"><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[color:var(--status-amber,#d29922)]" />{slugProblem}</p>}
        {error && <SettingsNotice text={error} />}
      </div>
    </Group>
  );
}

export { slugFromName };

/**
 * V19 Hosting: apps this environment runs on the workspace's own rented servers. Read-only here;
 * servers and targets are added in the web cockpit, and deploys/rollbacks go through Deployments.
 */
export function HostingTargetsPanel({ environmentId }: { environmentId: string }) {
  const [targets, setTargets] = useState<HostingTargetView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    Promise.resolve().then(() => desktopClient.listHostingTargets(environmentId)).then((r) => { if (live) { if (r.ok) setTargets(r.data.targets); else setError(humanError(r.error, "Hosted apps couldn't be loaded.")); } }, () => { if (live) setError("Hosted apps couldn't be loaded."); });
    return () => { live = false; };
  }, [environmentId, attempt]);
  const healthLabel = { online: "Online", offline: "Offline", waiting_for_agent: "Waiting for the agent", revoked: "Removed" } as const;
  return (
    <section aria-labelledby={`hosting-targets-${environmentId}`} className="mt-2 space-y-2 border-t border-white/4 pt-3">
      <h4 id={`hosting-targets-${environmentId}`} className="text-[12px] font-medium text-zinc-200">Hosted on your servers</h4>
      <p className="text-[12px] text-zinc-500">Apps this environment runs on servers you rent and connect to V19. A deploy runs the exact image CI built for the commit, checks its health path, then moves the domains to it; if the health check fails, the old version keeps serving. Add servers and apps in the web cockpit under Hosting.</p>
      {targets && targets.length > 0 && (
        <ul className="divide-y divide-white/5 rounded-lg border border-white/8">
          {targets.map((t) => {
            const last = t.rollouts[0];
            return (
              <li key={t.id} className="space-y-1 px-3 py-2 text-[12px] text-zinc-300">
                <p className="min-w-0 break-all"><span className="text-zinc-100">{t.repositoryFullName}</span> → {t.server ? `${t.server.name} (${healthLabel[t.server.health]})` : "server unavailable"} · port {t.port} · health {t.healthPath}{t.domains.length > 0 ? ` · ${t.domains.join(", ")}` : ""}</p>
                {last ? <p className="text-[12px] text-zinc-500">Last rollout: {({ pending: "Waiting", pulling: "Pulling the image", starting: "Starting", healthy: "Running", failed: "Failed", superseded: "Replaced" } as Record<string, string>)[last.status] ?? last.status} · {last.commitSha.slice(0, 7)}{last.reason ? ` · ${last.reason}` : ""}</p> : <p className="text-[12px] text-zinc-500">Not deployed yet. Deploy it from Deployments.</p>}
              </li>
            );
          })}
        </ul>
      )}
      {targets && targets.length === 0 && <p className="craft-empty-line">No apps hosted on your own servers in this environment.</p>}
      {error && <SettingsNotice text={error} onRetry={() => setAttempt((a) => a + 1)} />}
      <WebButton href="/control/hosting" label="Manage hosting in the cockpit" />
    </section>
  );
}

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
      <p className="text-[12px] text-zinc-500">Give a repository its own ECS service here and V19 deploys the exact image digest your CI reported for the commit, using .github/workflows/v19-deploy-aws-ecs-image.yml (it must match V19&apos;s template exactly). Promotion then requires the same digest to have succeeded in the earlier environment. Repositories without a service target keep using the restart target above.</p>
      {targets && targets.length > 0 && (
        <ul className="divide-y divide-white/5 rounded-lg border border-white/8">
          {targets.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px] text-zinc-300">
              <span className="min-w-0 break-all"><span className="text-zinc-100">{t.repositoryFullName}</span> → {t.ecsCluster}/{t.ecsService} · container {t.containerName} · {t.imageRepository} ({t.region})</span>
              <button type="button" disabled={busy} onClick={() => void remove(t.repositoryFullName)} className="btn-secondary btn-sm">Remove</button>
            </li>
          ))}
        </ul>
      )}
      {targets && targets.length === 0 && <p className="craft-empty-line">No service targets. Every repository restarts the default target.</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block text-[12px] text-zinc-500">Repository</span>
          <input list={`service-target-repos-${environmentId}`} value={form.repositoryFullName} onChange={set("repositoryFullName")} placeholder="owner/repo" className={input} />
          <datalist id={`service-target-repos-${environmentId}`}>{repositories.map((r) => <option key={r} value={r} />)}</datalist>
        </label>
        {fields.map(([key, label, placeholder]) => (
          <label key={key} className="block"><span className="mb-1 block text-[12px] text-zinc-500">{label}</span><input value={form[key]} onChange={set(key)} placeholder={placeholder} className={input} /></label>
        ))}
      </div>
      <button type="button" disabled={busy || Object.values(form).some((v) => !v.trim())} onClick={() => void save()} className="btn-primary">{busy ? "Saving…" : "Save service target"}</button>
      {error && <SettingsNotice text={error} />}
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
      <p className="text-[12px] text-zinc-500">Deploy a repository with its own GitHub Actions workflow, for any cloud or platform. V19 runs every gate first, then starts the workflow with the inputs <span className="font-mono">environment</span>, <span className="font-mono">commit</span>, <span className="font-mono">digest</span> and <span className="font-mono">v19_execution</span>; the workflow must declare all four. A run that builds a different commit is never counted as a success.</p>
      {targets && targets.length > 0 && (
        <ul className="divide-y divide-white/5 rounded-lg border border-white/8">
          {targets.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px] text-zinc-300">
              <span className="min-w-0 break-all"><span className="text-zinc-100">{t.repositoryFullName}</span> → .github/workflows/{t.workflowFile}</span>
              <button type="button" disabled={busy} onClick={() => void remove(t.repositoryFullName)} className="btn-secondary btn-sm">Remove</button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block text-[12px] text-zinc-500">Repository</span>
          <input list={`workflow-target-repos-${environmentId}`} value={repositoryFullName} onChange={(e) => setRepositoryFullName(e.target.value)} placeholder="owner/repo" className={input} />
          <datalist id={`workflow-target-repos-${environmentId}`}>{repositories.map((r) => <option key={r} value={r} />)}</datalist>
        </label>
        <label className="block"><span className="mb-1 block text-[12px] text-zinc-500">Workflow file</span><input value={workflowFile} onChange={(e) => setWorkflowFile(e.target.value)} placeholder="deploy.yml" className={input} /></label>
      </div>
      <RolloutStrategyHelper onUseWorkflow={(filename) => setWorkflowFile(filename)} />
      {otherEnvironments.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-[12px] text-zinc-500">Also use this workflow in</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {otherEnvironments.map((o) => (
              <label key={o.id} className="flex items-center gap-2 text-[12px] text-zinc-400">
                <input type="checkbox" checked={alsoApplyTo.has(o.id)} onChange={(e) => setAlsoApplyTo((current) => { const next = new Set(current); if (e.target.checked) next.add(o.id); else next.delete(o.id); return next; })} />
                {o.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <button type="button" disabled={busy || !repositoryFullName.trim() || !workflowFile.trim()} onClick={() => void save()} className="btn-primary">{busy ? "Saving…" : "Save workflow target"}</button>
      {error && <SettingsNotice text={error} />}
    </section>
  );
}

/** Repositories this environment deploys with their own `.v19/deploy.json`, run by V19 Runner servers of the workspace, rolling across several when chosen. */
export function RunnerTargetsEditor({ environmentId, repositories }: { environmentId: string; repositories: string[] }) {
  const [state, setState] = useState<{ targets: Array<{ id: string; repositoryFullName: string; serverId: string; serverIds?: string[]; rolloutWindow?: string | null; onFailure?: string | null }>; servers: Array<{ id: string; name: string; ready: boolean }> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [repositoryFullName, setRepositoryFullName] = useState("");
  // Servers in rollout order: the order they are ticked is the order they deploy in.
  const [chosen, setChosen] = useState<string[]>([]);
  const [windowText, setWindowText] = useState("1");
  const [onFailure, setOnFailure] = useState<"stop" | "ask">("stop");
  const [saved, setSaved] = useState<string | null>(null);
  const load = useCallback(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.listRunnerTargets(environmentId)).then((r) => { if (live) { if (r.ok) setState(r.data); else setError(humanError(r.error, "Runner targets couldn't be loaded.")); } }, () => { if (live) setError("Runner targets couldn't be loaded."); });
    return () => { live = false; };
  }, [environmentId]);
  useEffect(() => load(), [load]);
  const parsedWindow = parseRolloutWindow(windowText);
  const rolloutWindow = parsedWindow.ok ? parsedWindow.window : { kind: "count" as const, size: 1 };
  const serverName = (id: string) => state?.servers.find((s) => s.id === id)?.name ?? "a removed server";
  const toggle = (id: string) => setChosen((list) => list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const move = (id: string, by: -1 | 1) => setChosen((list) => {
    const i = list.indexOf(id); const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return list;
    const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; return next;
  });
  async function save() {
    setBusy(true); setError(null); setSaved(null);
    try {
      const r = await desktopClient.saveRunnerTarget({ environmentId, repositoryFullName, serverIds: chosen, rolloutWindow: chosen.length > 1 ? rolloutWindowText(rolloutWindow) : null, onFailure });
      if (!r.ok) { setError(humanError(r.error, "The runner target couldn't be saved.")); return; }
      const off = chosen.filter((id) => state?.servers.find((s) => s.id === id)?.ready === false).map(serverName);
      const where = chosen.length === 1 ? serverName(chosen[0]) : `${chosen.length} servers, ${rolloutWindowLabel(rolloutWindow, chosen.length).toLowerCase()}`;
      setSaved(`Saved. The next deploy of ${repositoryFullName.trim()} here runs on ${where}.${off.length ? ` It won't start until jobs are switched on for ${off.join(", ")} under Runners in the cockpit.` : ""}`);
      setRepositoryFullName(""); setChosen([]); setWindowText("1"); setOnFailure("stop"); load();
    } finally { setBusy(false); }
  }
  function edit(t: { repositoryFullName: string; serverId: string; serverIds?: string[]; rolloutWindow?: string | null; onFailure?: string | null }) {
    setRepositoryFullName(t.repositoryFullName);
    setOnFailure(t.onFailure === "ask" ? "ask" : "stop");
    setChosen(t.serverIds?.length ? t.serverIds : [t.serverId]);
    setWindowText(t.rolloutWindow ?? "all");
    setSaved(null); setError(null);
  }
  async function remove(repo: string) {
    setBusy(true); setError(null); setSaved(null);
    try {
      const r = await desktopClient.removeRunnerTarget(environmentId, repo);
      if (!r.ok) { setError(humanError(r.error, "The runner target couldn't be removed.")); return; }
      setSaved(`Removed. ${repo} no longer deploys here on a V19 Runner.`);
      load();
    } finally { setBusy(false); }
  }
  const input = "w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25";
  const batches = chosen.length > 1 ? rolloutBatches(chosen, rolloutWindow) : [];
  return (
    <section aria-labelledby={`runner-targets-${environmentId}`} className="mt-2 space-y-2 border-t border-white/4 pt-3">
      <h4 id={`runner-targets-${environmentId}`} className="text-[12px] font-medium text-zinc-200">V19 Runner targets (no GitHub Actions)</h4>
      <p className="text-[12px] text-zinc-500">V19 runs the deploy itself on your servers. After every gate passes, each server&apos;s runner takes the repository&apos;s <span className="font-mono">.v19/deploy.json</span> at the exact approved commit and runs its steps with this environment&apos;s variables and V19 Secrets. With several servers it rolls out in batches: a batch starts only after every server before it succeeded, and a failure stops the rollout before it touches the rest.</p>
      {state && state.targets.length > 0 && (
        <ul className="divide-y divide-white/5 rounded-lg border border-white/8">
          {state.targets.map((t) => {
            const ids = t.serverIds?.length ? t.serverIds : [t.serverId];
            const off = ids.filter((id) => state.servers.find((s) => s.id === id)?.ready === false).map(serverName);
            const w = parseRolloutWindow(t.rolloutWindow);
            return (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px] text-zinc-300">
                <span className="min-w-0 break-all">
                  <span className="text-zinc-100">{t.repositoryFullName}</span> → {ids.map(serverName).join(" → ")}
                  {ids.length > 1 && <span className="block text-zinc-500">{rolloutWindowLabel(w.ok ? w.window : { kind: "count", size: 1 }, ids.length)}</span>}
                  {t.onFailure === "ask" && <span className="block text-zinc-500">{onFailureLabel("ask")}</span>}
                  {off.length > 0 && <span className="block text-amber-200/80">Jobs switched off on {off.join(", ")}: deploys here won&apos;t start until they&apos;re on (cockpit → Runners).</span>}
                </span>
                <span className="flex gap-1.5">
                  <button type="button" disabled={busy} onClick={() => edit(t)} className="btn-secondary btn-sm">Change</button>
                  <button type="button" disabled={busy} onClick={() => void remove(t.repositoryFullName)} className="btn-secondary btn-sm">Remove</button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {state && state.servers.length === 0 ? <p className="text-[12px] text-zinc-500">Add a server under Hosting in the cockpit and switch it on for jobs under Runners first.</p> : (
        <div className="space-y-2">
          <label className="block"><span className="mb-1 block text-[12px] text-zinc-500">Repository</span>
            <input list={`runner-target-repos-${environmentId}`} value={repositoryFullName} onChange={(e) => setRepositoryFullName(e.target.value)} placeholder="owner/repo" className={input} />
            <datalist id={`runner-target-repos-${environmentId}`}>{repositories.map((r) => <option key={r} value={r} />)}</datalist>
          </label>
          <fieldset>
            <legend className="mb-1 text-[12px] text-zinc-500">Servers, in the order they deploy</legend>
            <ul className="flex flex-wrap gap-1.5">
              {(state?.servers ?? []).map((s) => {
                const at = chosen.indexOf(s.id);
                return (
                  <li key={s.id}>
                    <button type="button" aria-pressed={at >= 0} onClick={() => toggle(s.id)} className={`rounded-full border px-2.5 py-1 text-[12px] ${at >= 0 ? "border-sky-400/50 bg-sky-400/10 text-sky-100" : "border-white/10 text-zinc-400"}`}>
                      {at >= 0 ? `${at + 1}. ` : ""}{s.name}{s.ready ? "" : " (jobs off)"}
                    </button>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          {chosen.length > 1 && (
            <div className="space-y-2 rounded-lg border border-white/8 p-2">
              <label className="block"><span className="mb-1 block text-[12px] text-zinc-500">Roll out</span>
                <select value={windowText} onChange={(e) => setWindowText(e.target.value)} className={input}>
                  <option value="1">One server at a time</option>
                  {chosen.length > 2 && <option value="2">Two servers at a time</option>}
                  <option value="25%">25% at a time</option>
                  <option value="50%">Half at a time</option>
                  <option value="all">All at once</option>
                </select>
              </label>
              <ol className="space-y-1" aria-label="Batches">
                {batches.map((batch, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-1.5 text-[12px] text-zinc-400">
                    <span className="w-14 shrink-0 text-zinc-500">Batch {i + 1}</span>
                    {batch.map((id) => (
                      <span key={id} className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5">
                        {serverName(id)}
                        <button type="button" aria-label={`Move ${serverName(id)} earlier`} disabled={chosen.indexOf(id) === 0} onClick={() => move(id, -1)} className="text-zinc-500 disabled:opacity-30">↑</button>
                        <button type="button" aria-label={`Move ${serverName(id)} later`} disabled={chosen.indexOf(id) === chosen.length - 1} onClick={() => move(id, 1)} className="text-zinc-500 disabled:opacity-30">↓</button>
                      </span>
                    ))}
                  </li>
                ))}
              </ol>
              <p className="text-[12px] text-zinc-500">{rolloutWindowLabel(rolloutWindow, chosen.length)}. If a server fails, the servers after it are not touched.</p>
            </div>
          )}
          {chosen.length > 0 && (
            <label className="block"><span className="mb-1 block text-[12px] text-zinc-500">When a step fails</span>
              <select value={onFailure} onChange={(e) => setOnFailure(e.target.value === "ask" ? "ask" : "stop")} className={input}>
                <option value="stop">Stop the deploy</option>
                <option value="ask">Pause and ask someone (retry, go on without that server, or stop)</option>
              </select>
              <span className="mt-1 block text-[12px] text-zinc-500">{onFailureLabel(onFailure)}. A pause nobody answers in 24 hours ends as a stop.</span>
            </label>
          )}
        </div>
      )}
      <button type="button" disabled={busy || !repositoryFullName.trim() || chosen.length === 0} onClick={() => void save()} className="btn-primary">{busy ? "Saving…" : "Save runner target"}</button>
      {saved && <p role="status" className="text-[12px] text-zinc-300">{saved}</p>}
      {error && <SettingsNotice text={error} />}
    </section>
  );
}

/** Where this environment deploys to (configuration only). Deployments themselves start from the Deployments tab. */
function DeploymentTargetPanel({ environment, environments, onOpenDeployments }: { environment: EnvironmentListItem; environments: EnvironmentListItem[]; onOpenDeployments?: () => void }) {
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
  const [deployRepositories, setDeployRepositories] = useState<Array<{ id: string; displayName: string; provider: string }>>([]);
  const [savedTarget, setSavedTarget] = useState<{ region: string; ecsCluster: string; ecsService: string } | null>(null);

  const [targetAttempt, setTargetAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setLoaded(false); setLoadError(null);
    void Promise.resolve().then(() => Promise.all([desktopClient.getDeploymentTarget(environmentId), desktopClient.listRepositories()])).then(([result, repositories]) => {
      if (!live) return;
      if (result.ok) {
        if (result.data.target) {
          setRoleArn(result.data.target.roleArn);
          setRegion(result.data.target.region);
          setEcsCluster(result.data.target.ecsCluster);
          setEcsService(result.data.target.ecsService);
          setSavedTarget({ region: result.data.target.region, ecsCluster: result.data.target.ecsCluster, ecsService: result.data.target.ecsService });
        }
      } else {
        setLoadError(plainError(result.error));
      }
      if (repositories.ok) setDeployRepositories(repositories.data.repositories.filter((repository) => repository.provider === "github"));
      setLoaded(true);
    }, () => {
      // A request that throws must not leave this panel on "Loading…" for good.
      if (!live) return;
      setLoadError("The service didn't answer. The saved deploy target is unchanged.");
      setLoaded(true);
    });
    return () => { live = false; };
  }, [environmentId, targetAttempt]);

  async function save() {
    setSaving(true); setSaveError(null); setSaveOk(false);
    try {
      const result = await desktopClient.saveDeploymentTarget({ environmentId, roleArn: roleArn.trim(), region: region.trim(), ecsCluster: ecsCluster.trim(), ecsService: ecsService.trim() });
      if (!result.ok) { setSaveError(plainError(result.error)); return; }
      setSavedTarget({ region: region.trim(), ecsCluster: ecsCluster.trim(), ecsService: ecsService.trim() });
      setSaveOk(true);
      setTimeout(() => setSaveOk(false), 1500);
    } finally {
      setSaving(false);
    }
  }

  const targetProblems = deployTargetProblems({ roleArn, region, ecsCluster, ecsService });
  const targetDirty = savedTarget ? (region.trim() !== savedTarget.region || ecsCluster.trim() !== savedTarget.ecsCluster || ecsService.trim() !== savedTarget.ecsService) : Boolean(region || ecsCluster || ecsService || roleArn);
  if (!loaded) return <div role="status" className="px-4 py-3 text-[12px] text-zinc-500">Checking the deploy target…</div>;
  if (loadError) return <div role="alert"><ActionRow title="Couldn't check the deploy target" detail={loadError} action={<button type="button" className="btn-secondary" onClick={() => setTargetAttempt((n) => n + 1)}>Try again</button>} /></div>;
  return (
    <div className="border-t border-white/4 bg-black/20 px-4 py-3 space-y-3">
      <div className="rounded-lg border border-white/[0.07] bg-white/2.5 px-3 py-2.5 text-[12px] text-zinc-400">
        {savedTarget
          ? <><span className="font-medium text-zinc-200">{environment.name}</span> deploys only to <span className="font-mono text-zinc-300">{savedTarget.region} / {savedTarget.ecsCluster} / {savedTarget.ecsService}</span> (saved target).</>
          : <><span className="font-medium text-zinc-200">{environment.name}</span> has no saved AWS ECS target. That is fine when it deploys through a GitHub workflow, V19 Hosting or a V19 Runner; this target is only for deploying straight to ECS.</>}
        {targetDirty && <span className="mt-1 block text-zinc-200">Unsaved changes below aren't used until you save them.</span>}
        {environment.tier === "prod" ? " Production stays blocked until the full promotion evidence is valid." : " Changes remain isolated from production."}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <LabeledInput label="Role ARN" placeholder="arn:aws:iam::123456789012:role/v19-deploy" value={roleArn} onChange={setRoleArn} />
        <LabeledInput label="Region" placeholder="us-east-2" value={region} onChange={setRegion} />
        <LabeledInput label="ECS cluster" placeholder="prod-cluster" value={ecsCluster} onChange={setEcsCluster} />
        <LabeledInput label="ECS service" placeholder="web-service" value={ecsService} onChange={setEcsService} />
      </div>
      <div className="flex items-center gap-3">
        <button data-help-id="settings.workspace.deploy-target-save" type="button" onClick={() => void save()} disabled={saving || targetProblems.length > 0} aria-describedby={targetProblems.length ? `deploy-target-hint-${environmentId}` : undefined} className="btn-primary">
          {saving ? "Saving…" : "Save deploy target"}
        </button>
        {saveOk && <span className="text-[12px] text-emerald-300">Saved</span>}
        {!saveOk && targetProblems.length > 0 && <span id={`deploy-target-hint-${environmentId}`} role="status" className="text-[12px] text-amber-300">{targetProblems.join(" ")}</span>}
      </div>
      {saveError && <SettingsNotice text={saveError} />}

      <HostingTargetsPanel environmentId={environmentId} />
      <ServiceTargetsEditor environmentId={environmentId} repositories={deployRepositories.map((r) => r.displayName)} onChanged={() => undefined} />
      <WorkflowTargetsEditor environmentId={environmentId} repositories={deployRepositories.map((r) => r.displayName)} otherEnvironments={environments.filter((e) => e.id !== environmentId && !e.archivedTenant).map((e) => ({ id: e.id, name: e.name }))} onChanged={() => undefined} onRepositoryRegistered={(repository) => { setDeployRepositories((current) => current.some((r) => r.id === repository.id) ? current : [...current, repository]); }} />
      <RunnerTargetsEditor environmentId={environmentId} repositories={deployRepositories.map((r) => r.displayName)} />
      <StartDeploymentsHint onOpenDeployments={onOpenDeployments} />
    </div>
  );
}

/** Settings only configures environments; this points to where deployments start. */
export function StartDeploymentsHint({ onOpenDeployments }: { onOpenDeployments?: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2.5 text-[12px] text-zinc-300">
      <span>Deployments are started from the Deployments tab: readiness, dispatch, approvals, rollbacks and ring rollouts.</span>
      {onOpenDeployments && <button data-help-id="settings.workspace.open-deployments" type="button" onClick={onOpenDeployments} className="btn-secondary btn-sm">Open Deployments</button>}
    </div>);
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

type IdentityPage = "sign-in" | "chat" | "enterprise";
const identityPages: ReadonlyArray<{ id: IdentityPage; label: string }> = [
  { id: "sign-in", label: "Company sign-in" },
  { id: "chat", label: "Approve from chat" },
  { id: "enterprise", label: "Enterprise" },
];
/**
 * Identity holds three separate settings (company sign-in, chat approvals, enterprise linking).
 * They read as short sub-pages; all three stay mounted (hidden) so in-progress forms survive switching.
 */
function IdentityPages({ identity }: { identity: VerifiedDesktopIdentity }) {
  const [page, setPage] = useState<IdentityPage>("sign-in");
  return <div className="studio-settings-identity-pages">
    <PageTabs idPrefix="settings-identity" label="Identity pages" tabs={identityPages} current={page} onChange={setPage} className="studio-settings-page-tabs" />
    <PageTabPanel tabsPrefix="settings-identity" id="sign-in" current={page} className="studio-settings-section-panel"><IdentitySection identity={identity} /></PageTabPanel>
    <PageTabPanel tabsPrefix="settings-identity" id="chat" current={page} className="studio-settings-section-panel"><ChatApprovalsSection /></PageTabPanel>
    <PageTabPanel tabsPrefix="settings-identity" id="enterprise" current={page} className="studio-settings-section-panel"><EnterpriseSection /></PageTabPanel>
  </div>;
}

function identityProviderStatus(p: IdentityProviderListItem): { label: string; className: string } {
  if (p.revokedAt || p.status === "revoked") return { label: "Revoked", className: "bg-zinc-500/15 text-zinc-400" };
  if (p.status === "active") return { label: "Active", className: "bg-emerald-500/15 text-emerald-300" };
  if (p.status === "needs_attention") return { label: "Needs attention", className: "bg-rose-500/15 text-rose-300" };
  if (p.status === "pending") return { label: "Setup not finished", className: "bg-white/4 text-amber-300" };
  return { label: sentenceCase(p.status), className: "bg-white/6 text-zinc-300" };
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
      {!canAdminister && <p role="note" className="mb-3 text-[12px] text-zinc-400">You can see this workspace's company sign-in setup. Only owners and admins can change it.</p>}
      <Group label="Identity providers">
        {loadError && <div role="alert"><ActionRow title={providers === null ? "Couldn't check identity providers" : "Couldn't refresh identity providers"} detail={`${/[.!?]$/.test(loadError.trim()) ? loadError.trim() : `${loadError.trim()}.`} Sign-in keeps working as it was.`} action={<button data-help-id="settings.workspace.identity-retry" type="button" className="btn-secondary" onClick={load}>Try again</button>} /></div>}
        {providers === null && loadError === null && <ActionRow title="Checking…" detail="Reading this workspace's identity providers." action={null} />}
        {providers !== null && providers.length === 0 && <ActionRow title="No identity provider yet" detail="Add one below. It stays pending, and sign-in is unaffected, until you finish the setup steps and activate it." action={null} />}
        {(providers ?? []).map((p) => {
          const status = identityProviderStatus(p);
          return <ActionRow
            key={p.id}
            title={`${p.protocol.toUpperCase()} · ${p.issuerOrEntityId}`}
            detail={[p.managedDomains.length ? p.managedDomains.join(", ") : "No domains yet", p.requireMfaClaim ? "MFA required" : "", p.enforceSso ? "Company sign-in required" : ""].filter(Boolean).join(" · ")}
            action={<div className="flex shrink-0 items-center gap-3"><span className={`studio-settings-idp-status rounded-full px-2 py-0.5 text-[12px] ${status.className}`}>{status.label}</span>{!p.revokedAt && canAdminister ? <RevokeProviderButton id={p.id} onRevoked={load} /> : null}</div>}
          />;
        })}
      </Group>
      <fieldset disabled={!canAdminister} className="contents">
      {(providers ?? []).filter((p) => (p.protocol === "oidc" || p.protocol === "saml") && !p.revokedAt && p.status !== "revoked").map((p) => <OidcSetupPanel key={p.id} provider={p} onChanged={load} />)}
      <NewIdentityProviderForm onCreated={load} />
      <ScimPreviewPanel />
      </fieldset>
    </div>
  );
}

type EnforcementPreview = { wouldBeStopped: { email: string; methods: string[] }[] | null; notSeen: string[] };

/** Requiring company sign-in needs a second look when it would stop someone or V19 can't tell. */
function previewNeedsConfirm(p: EnforcementPreview | "loading" | "unavailable"): boolean {
  return p === "unavailable" || (typeof p === "object" && (p.wouldBeStopped === null || p.wouldBeStopped.length > 0));
}

/** Who requiring company sign-in would stop now, from the last 30 days of sign-ins (lib/iam/companySignIn.ts). */
function EnforcementPreviewNote({ preview }: { preview: EnforcementPreview | "loading" | "unavailable" }) {
  if (preview === "loading") return <p>Checking who signs in another way…</p>;
  if (preview === "unavailable" || preview.wouldBeStopped === null) return <p className="text-zinc-300">V19 couldn&apos;t read recent sign-ins, so it can&apos;t say who this would stop.</p>;
  const stopped = preview.wouldBeStopped;
  return (
    <div className="space-y-1">
      {stopped.length === 0
        ? <p className="text-zinc-300">Nobody on these domains signed in another way in the last 30 days.</p>
        : <>
            <p className="text-zinc-300">{stopped.length === 1 ? "1 person" : `${stopped.length} people`} on these domains signed in another way in the last 30 days. They&apos;d have to use company sign-in from now on:</p>
            <ul className="space-y-0.5">{stopped.slice(0, 8).map((p) => <li key={p.email} className="break-all">{p.email} · {p.methods.join(", ")}</li>)}</ul>
            {stopped.length > 8 && <p>and {stopped.length - 8} more (see Members → People in the cockpit).</p>}
          </>}
      {preview.notSeen.length > 0 && <p>{preview.notSeen.length === 1 ? "1 person hasn't" : `${preview.notSeen.length} people haven't`} signed in for 30 days, so V19 can&apos;t tell how they sign in.</p>}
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
  const [preview, setPreview] = useState<EnforcementPreview | "loading" | "unavailable">("loading");
  useEffect(() => {
    if (provider.status !== "active" || provider.enforceSso) return;
    let live = true;
    setPreview("loading");
    void desktopClient.identityProviderEnforcementPreview(provider.id).then((r) => { if (live) setPreview(r.ok ? r.data : "unavailable"); });
    return () => { live = false; };
  }, [provider.id, provider.status, provider.enforceSso]);
  async function run(step: string, fn: () => Promise<{ ok: boolean; error?: string }>, done: string) {
    setBusy(step); setMessage(null);
    try {
      const r = await fn();
      setMessage(r.ok ? done : humanError(r.error, "That step did not complete."));
      if (r.ok) onChanged();
    } finally { setBusy(null); }
  }
  const inputClass = "w-full rounded-md border border-white/10 bg-black/30 px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder:text-zinc-600";
  const button = "rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[12px] text-zinc-200 hover:bg-white/10 disabled:opacity-50";
  const testAge = provider.lastTestAssertionAt ? Date.now() - new Date(provider.lastTestAssertionAt).getTime() : null;
  return (
    <Group label={`Set up company sign-in: ${provider.issuerOrEntityId}`}>
      <div className="space-y-4 px-4 py-3 text-xs text-zinc-400">
        {provider.protocol === "saml" ? (
          <div className="space-y-1">
            <p className="text-zinc-200">1. Add V19 to your identity provider</p>
            <p>Service provider metadata: <code className="select-all break-all text-zinc-200">{`${cockpitOrigin()}/api/sso/saml/${provider.id}/metadata`}</code></p>
            <p>Entity ID is the same URL. Reply (ACS) URL: <code className="select-all text-zinc-200">{`${cockpitOrigin()}/api/sso/saml/acs`}</code>. Send the email as the NameID and sign the assertion.</p>
            <p>People can also start from V19&apos;s tile in your identity provider&apos;s app portal; V19 then starts a normal sign-in with this connection.</p>
          </div>
        ) : <>
        <p>Register this redirect URI with your identity provider: <code className="select-all text-zinc-200">{`${cockpitOrigin()}/api/sso/oidc/callback`}</code></p>
        <p>For an app tile in your identity provider&apos;s portal, set its initiate login URI to <code className="select-all break-all text-zinc-200">{`${cockpitOrigin()}/api/sso/oidc/initiate?iss=${encodeURIComponent(provider.issuerOrEntityId)}`}</code></p>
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
            <p>When on, people with an email on a verified domain can only sign in through your identity provider; password, Google, GitHub and GitLab sign-in are refused for them. Turning it on also signs out the desktop apps of members on those domains, and browser sessions that used another method stop working; they sign in again with company sign-in. Workspace owners can still use their usual sign-in, so a broken identity provider can&apos;t lock you out. Only owners can change this.</p>
            {!provider.enforceSso && <EnforcementPreviewNote preview={preview} />}
            <button type="button" className={button} disabled={busy !== null} onClick={() => void run("enforce", () => desktopClient.setIdentityProviderEnforcement(provider.id, !provider.enforceSso, !provider.enforceSso && previewNeedsConfirm(preview)), provider.enforceSso ? "Other sign-in methods are allowed again." : "Company sign-in is now required for your verified domains. Members on those domains sign in again with it.")}>{busy === "enforce" ? "Saving…" : provider.enforceSso ? "Stop requiring company sign-in" : previewNeedsConfirm(preview) ? "Require company sign-in anyway" : "Require company sign-in"}</button>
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
  const button = "rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[12px] text-zinc-200 hover:bg-white/10 disabled:opacity-50";
  const d = state?.ok ? state.data : null;
  const linked = d?.slack.linked ?? [];
  return (
    <div className="mt-8">
      <SectionHeading title="Approve from chat" detail="Vote on approval requests from Slack or Microsoft Teams. Your vote is recorded as your V19 account and counts once, in Slack or here. Your current role is checked on every vote, and coding changes are still reviewed in V19." />
      <Group label="Slack">
        <div className="space-y-3 px-4 py-3 text-xs text-zinc-400">
          {!d ? <p role="status" className="craft-loading">Checking Slack…</p> : !d.slack.configured ? <p>Slack approvals are not switched on for this V19 service yet.</p> : !d.slack.connected ? <p>Connect Slack under Integrations first.</p> : <>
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
        <div className="space-y-3 px-4 py-3 text-xs text-zinc-400">
          {!d ? <p role="status" className="craft-loading">Checking Teams…</p> : !d.teams?.configured ? <p>Teams approvals are not switched on for this V19 service yet.</p> : <>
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
  const button = "rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[12px] text-zinc-200 hover:bg-white/10 disabled:opacity-50";
  const current = list?.find((e) => e.currentWorkspaceLinked);
  const ov = overview?.ok ? overview.data : null;
  return (
    <div className="mt-8">
      <SectionHeading title="Enterprise" detail="Group several workspaces under one set of enterprise admins, who see a read-only summary of each. Linking needs both sides: an enterprise admin issues a one-time code and the workspace's owner redeems it. The enterprise never gets access to a workspace's records, credentials or actions." />
      <Group label="This workspace">
        <div className="space-y-3 px-4 py-3 text-xs text-zinc-400">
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
          <div className="overflow-x-auto px-4 py-3">
            <table className="w-full text-left text-[12px] text-zinc-300">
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
    <section aria-label="AI spend" className="mt-4 border-t border-white/5 pt-4">
      <p className="text-[12px] text-zinc-200">AI spend in {ai.month}: <span className="tabular-nums">{usd(ai.totalBilledCents)}</span></p>
      <p className="mt-1 text-[12px] text-zinc-500">Prepaid credits never expire. Set a monthly budget per workspace: AI work there stops at the budget and a warning shows at 80%. Leave it empty for no budget.</p>
      <table className="mt-2 w-full text-left text-[12px] text-zinc-300">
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
        <span className="text-[12px] text-zinc-500">{copied ? "Copied. Paste it into a spreadsheet." : "Spend by workspace and by person, for finance to bill each team. Scheduled and automated runs show as Automated."}</span>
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
    <div className="flex flex-col items-end gap-2">
      <button data-help-id="settings.workspace.identity-provider-revoke" type="button" onClick={() => void revoke()} disabled={busy} className="btn-secondary btn-sm btn-danger">
        {busy ? "Revoking…" : "Revoke"}
      </button>
      {error && <SettingsNotice text={error} />}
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

  const problems = identityProviderProblems({ protocol, issuer, metadataDocument, domains, claimKey, claimValue });
  const canSubmit = problems.length === 0;

  return (
    <Group label="Connect an identity provider">
      <div className="px-4 py-3 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-[12px] text-zinc-500">Protocol</span>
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
          <LabeledInput label="Claim value" placeholder="v19-admins" value={claimValue} onChange={setClaimValue} />
          <label className="block">
            <span className="mb-1 block text-[12px] text-zinc-500">Maps to role</span>
            <select data-help-id="settings.workspace.identity-mapped-role" value={role} onChange={(event) => setRole(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              {[{ value: "owner", label: "Owner" }, ...ROLE_OPTIONS].map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2 text-xs text-zinc-400">
          <input data-help-id="settings.workspace.identity-require-mfa-pending" type="checkbox" checked={requireMfaClaim} onChange={(event) => setRequireMfaClaim(event.target.checked)} />
          Require MFA claim at sign-in (fails closed if absent, once live)
        </label>
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.identity-provider-save-pending" type="button" aria-describedby={problems.length ? "identity-provider-save-hint" : undefined} onClick={() => void submit()} disabled={busy || !canSubmit} className="btn-primary">
            {busy ? "Saving…" : "Save (pending)"}
          </button>
          {ok && <span className="text-[12px] text-emerald-300">Saved — pending</span>}
          {!ok && !busy && problems.length > 0 && <span id="identity-provider-save-hint" role="status" className="text-[12px] text-zinc-400">{problems[0]}{problems.length > 1 ? ` (${problems.length - 1} more below)` : ""}</span>}
        </div>
        {!ok && !busy && problems.length > 1 && <ul aria-label="Still needed before saving" className="list-disc space-y-0.5 pl-5 text-[12px] text-amber-300/90">{problems.slice(1).map((p) => <li key={p}>{p}</li>)}</ul>}
        {error && <SettingsNotice text={error} />}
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
    <details className="mb-6"><summary className="cursor-pointer text-xs text-zinc-400">Advanced: preview a SCIM sync (nothing runs)</summary><div className="mt-3">
    <Group label="SCIM sync preview">
      <div className="px-4 py-3 space-y-3">
        <LabeledTextArea label="Directory employees (JSON)" value={employeesJson} onChange={setEmployeesJson} />
        <LabeledTextArea label="Current grants (JSON)" value={grantsJson} onChange={setGrantsJson} />
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.scim-compute-preview" type="button" onClick={() => void preview()} disabled={busy} className="btn-primary">
            {busy ? "Computing…" : "Compute plan"}
          </button>
        </div>
        {error && <SettingsNotice text={error} />}
        {plan && (
          <div className="rounded-lg border border-white/10 bg-black/25 p-3">
            <p className="mb-2 text-[12px] text-zinc-500">{plan.joinersCount} joiner(s) · {plan.moversCount} mover(s) · {plan.leaversCount} leaver(s)</p>
            {plan.actions.length === 0 ? (
              <p className="craft-empty-line">No changes staged.</p>
            ) : (
              <ul className="space-y-1">
                {plan.actions.map((a, i) => (
                  <li key={i} className="text-[12px] text-zinc-300">
                    <span className="text-zinc-500">{({ grant_role: "Grant role", revoke_role: "Remove role", swap_role: "Change role", deactivate_user: "Deactivate" } as Record<string, string>)[a.kind] ?? sentenceCase(a.kind)}</span> — {a.userId}{a.role ? ` (${roleName(a.role)})` : ""}: <span className="text-zinc-500">{a.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Group></div></details>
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

const REPOSITORY_PROVIDER_NAMES: Record<string, string> = { github: "GitHub", gitlab: "GitLab", azuredevops: "Azure DevOps", forgejo: "V19 Code", other: "Other" };

function RepositoriesPanel() {
  const [repositories, setRepositories] = useState<RepositoryListItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [provider, setProvider] = useState("github");
  const [remoteOwner, setRemoteOwner] = useState("");
  const [remoteName, setRemoteName] = useState("");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A self-hosted server has no default host, so its https:// address is required.
  const needsUrl = provider === "forgejo";

  const [registered, setRegistered] = useState<string | null>(null);
  const load = useCallback(() => {
    setLoadError(null);
    void Promise.resolve().then(() => desktopClient.listRepositories()).then((result) => {
      if (result.ok) { setRepositories(result.data.repositories); setLoadError(null); }
      else setLoadError(plainError(result.error, "The service didn't answer. Registered repositories are unchanged."));
    }, () => setLoadError("The service didn't answer. Registered repositories are unchanged."));
  }, []);
  const wantedName = `${remoteOwner.trim()}/${remoteName.trim()}`.toLowerCase();
  const alreadyRegistered = Boolean(remoteOwner.trim() && remoteName.trim()) && (repositories ?? []).some((r) => r.provider === provider && r.displayName.toLowerCase() === wantedName);

  useEffect(() => { load(); }, [load]);

  async function register() {
    setBusy(true); setError(null); setRegistered(null);
    const name = `${remoteOwner.trim()}/${remoteName.trim()}`;
    try {
      const result = await desktopClient.registerRepository({ provider, remoteOwner, remoteName, ...(needsUrl ? { remoteUrl: remoteUrl.trim() } : {}) });
      // The server's owner/name codes are shared with other forms; say it in repository terms here.
      if (!result.ok) { setError(plainError(result.error === "owner_invalid" || result.error === "name_invalid" ? "repository_name_invalid" : result.error)); return; }
      setRemoteOwner(""); setRemoteName(""); setRemoteUrl("");
      setRegistered(name);
      load();
      // Other settings (branch policies) list repositories too; tell them to reload.
      window.dispatchEvent(new Event(REPOSITORIES_CHANGED));
    } catch {
      setError("The service didn't answer. Check the list before registering again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group label={repositories && repositories.length > 0 ? `Repositories · ${repositories.length}` : "Repositories"}>
      {loadError && <div role="alert"><ActionRow title="Couldn't check repositories" detail={loadError} action={<button data-help-id="settings.workspace.repository-retry" type="button" className="btn-secondary" onClick={load}>Try again</button>} /></div>}
      {repositories === null && !loadError && <ActionRow title="Checking…" detail="Reading the repositories registered in this workspace." action={null} />}
      {repositories !== null && repositories.length === 0 && <ActionRow title="No repositories registered" detail="Register one below, then add its deploy rules under Environments → Configure." action={null} />}
      {repositories !== null && repositories.length > 0 && <div className="settings-repository-list">{repositories.map((r) => (
        <ActionRow key={r.id} title={r.displayName} detail={`${REPOSITORY_PROVIDER_NAMES[r.provider] ?? r.provider} · default branch ${r.defaultBranch}`} action={null} />
      ))}</div>}
      <div className="px-4 py-3 space-y-3 border-t border-white/4">
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <span className="mb-1 block text-[12px] text-zinc-500">Provider</span>
            <select data-help-id="settings.workspace.repository-provider" value={provider} onChange={(event) => setProvider(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              <option value="github">GitHub</option>
              <option value="gitlab">GitLab</option>
              <option value="azuredevops">Azure DevOps</option>
              <option value="forgejo">V19 Code (Forgejo / Gitea)</option>
              <option value="other">Other</option>
            </select>
          </label>
          <LabeledInput label="Owner / org" placeholder="acme" value={remoteOwner} onChange={setRemoteOwner} />
          <LabeledInput label="Repo name" placeholder="widgets" value={remoteName} onChange={setRemoteName} />
        </div>
        {needsUrl && <LabeledInput label="Repository address" placeholder="https://code.example.com/acme/widgets" value={remoteUrl} onChange={setRemoteUrl} />}
        <div className="flex flex-wrap items-center gap-3">
          <button data-help-id="settings.workspace.repository-register" type="button" onClick={() => void register()} disabled={busy || alreadyRegistered || !remoteOwner.trim() || !remoteName.trim() || (needsUrl && !remoteUrl.trim().startsWith("https://"))} className="btn-primary">
            {busy ? "Registering…" : "Register repository"}
          </button>
          {alreadyRegistered && <p className="text-[12px] text-zinc-400">Already registered.</p>}
          {needsUrl && remoteUrl.trim() !== "" && !remoteUrl.trim().startsWith("https://") && <p className="text-[12px] text-zinc-400">The address must start with https://</p>}
          {registered && !error && <p role="status" className="text-[12px] text-zinc-300">Registered {registered}. Add its deploy rules in Environments → Configure.</p>}
        </div>
        {error && <div role="alert" className="-mx-4 border-t border-white/4"><ActionRow title="Couldn't register this repository" detail={error} action={null} /></div>}
      </div>
    </Group>
  );
}

function BranchPoliciesPanel({ fixedEnvironmentId }: { fixedEnvironmentId?: string } = {}) {
  const [policies, setPolicies] = useState<Array<{ id: string; repositoryId: string; environmentId: string; branchPattern: string; requirePrLink: boolean; requireReleaseTag: boolean; requireCodeowners: boolean; requireChangeTicket: boolean; requireTestsPassing: boolean; requireSignedCommits?: boolean; requireIndependentApprover?: boolean; requireHumanReviewForAgentChanges?: boolean; requiredCheckNames?: string[]; requirePromotionFromEnvironmentId: string | null }> | null>(null);
  const [repositories, setRepositories] = useState<Array<{ id: string; displayName: string }>>([]);
  const [environments, setEnvironments] = useState<Array<{ id: string; name: string; tier: string }>>([]);
  const [repositoryId, setRepositoryId] = useState("");
  const [environmentId, setEnvironmentId] = useState(fixedEnvironmentId ?? "");
  const [branchPattern, setBranchPattern] = useState("");
  const [requirePrLink, setRequirePrLink] = useState(true);
  const [requireReleaseTag, setRequireReleaseTag] = useState(false);
  const [requireCodeowners, setRequireCodeowners] = useState(false);
  const [requireChangeTicket, setRequireChangeTicket] = useState(false);
  const [requireTestsPassing, setRequireTestsPassing] = useState(true);
  const [requireSignedCommits, setRequireSignedCommits] = useState(false);
  const [requireIndependentApprover, setRequireIndependentApprover] = useState(false);
  const [requireHumanReviewForAgentChanges, setRequireHumanReviewForAgentChanges] = useState(false);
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

  // The Cover picture asked for a rule here: start the form on that repository and put the cursor in
  // the branch pattern, the one field still to fill.
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const take = () => {
      if (!fixedEnvironmentId) return;
      const wanted = takeRequestedBranchRule(fixedEnvironmentId);
      if (!wanted) return;
      setRepositoryId(wanted);
      requestAnimationFrame(() => { const input = form.current?.querySelector<HTMLInputElement>("input"); input?.scrollIntoView({ block: "center" }); input?.focus(); });
    };
    take();
    window.addEventListener(BRANCH_RULE_REQUESTED, take);
    return () => window.removeEventListener(BRANCH_RULE_REQUESTED, take);
  }, [fixedEnvironmentId]);

  const shownPolicies = (policies ?? []).filter(policy => !fixedEnvironmentId || policy.environmentId === fixedEnvironmentId);
  const selectedEnvironment = environments.find((environment) => environment.id === environmentId);
  const isProductionPolicy = selectedEnvironment?.tier === "prod";
  const policyBlockers = branchPolicyBlockers({ repositoryId, environmentId, branchPattern, isProduction: isProductionPolicy, promotionFromEnvironmentId: requirePromotionFromEnvironmentId });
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
        requireIndependentApprover,
        requireHumanReviewForAgentChanges,
        requiredCheckNames: requiredChecksText.split(",").map((n) => n.trim()).filter(Boolean),
        ...(requirePromotionFromEnvironmentId ? { requirePromotionFromEnvironmentId } : {}),
      });
      if (!result.ok) { setError(humanError(result.error, "The branch policy couldn't be saved.")); return; }
      setBranchPattern("");
      load();
      window.dispatchEvent(new Event(BRANCH_RULES_CHANGED));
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
      window.dispatchEvent(new Event(BRANCH_RULES_CHANGED));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group label={fixedEnvironmentId ? "Deploy rules for this environment (checked before every deploy)" : "Branch policies (enforced before deploy)"}>
      {policies !== null && shownPolicies.length === 0 && <ActionRow title="No deploy rules yet" detail="Choose which branches may deploy here and what each change needs first: a merged pull request, passing tests, a release tag and so on." action={null} />}
      {shownPolicies.map((p) => (
        <ActionRow key={p.id}
          title={`${p.branchPattern} → ${environments.find((e) => e.id === p.environmentId)?.name ?? "unknown environment"} · ${repositories.find((r) => r.id === p.repositoryId)?.displayName ?? "unknown repository"}`}
          detail={[p.requirePrLink && "merged PR", p.requireTestsPassing && (p.requiredCheckNames?.length ? `checks passing: ${p.requiredCheckNames.join(", ")}` : "tests passing"), p.requireSignedCommits && "signed commits", p.requireIndependentApprover && "approver who didn't write the change", p.requireHumanReviewForAgentChanges && "AI agent changes reviewed by someone who didn't work on them", p.requireReleaseTag && "release tag", p.requireCodeowners && "codeowners", p.requireChangeTicket && "change ticket", p.requirePromotionFromEnvironmentId && `promotion from ${environments.find((e) => e.id === p.requirePromotionFromEnvironmentId)?.name ?? "an earlier environment"}`].filter(Boolean).join(", ") || "no requirements set"}
          action={<button data-help-id="settings.workspace.branch-policy-remove" type="button" disabled={busy} onClick={() => void remove(p.id)} className="btn-secondary btn-sm">Remove</button>} />
      ))}
      <div className="px-4 py-3 space-y-3 border-t border-white/4">
        <div className={`grid ${fixedEnvironmentId ? "grid-cols-2" : "grid-cols-3"} gap-3`}>
          <label className="block">
            <span className="mb-1 block text-[12px] text-zinc-500">Repository</span>
            <select data-help-id="settings.workspace.branch-policy-repository" value={repositoryId} onChange={(event) => setRepositoryId(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              {repositories.length === 0 && <option value="">Register a repository first</option>}
              {repositories.map((repository) => <option key={repository.id} value={repository.id}>{repository.displayName}</option>)}
            </select>
          </label>
          {!fixedEnvironmentId && <label className="block">
            <span className="mb-1 block text-[12px] text-zinc-500">Environment</span>
            <select data-help-id="settings.workspace.branch-policy-environment" value={environmentId} onChange={(event) => { setEnvironmentId(event.target.value); setRequirePromotionFromEnvironmentId(""); }} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
              {environments.length === 0 && <option value="">Create an environment first</option>}
              {environments.map((environment) => <option key={environment.id} value={environment.id}>{environment.name} · {environment.tier}</option>)}
            </select>
          </label>}
          <div ref={form}><LabeledInput label="Branch pattern" placeholder="release/*" value={branchPattern} onChange={setBranchPattern} /></div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {[
            { label: "Require a linked, merged pull request", checked: requirePrLink, set: setRequirePrLink, locked: isProductionPolicy },
            { label: "Require repository tests to pass", checked: requireTestsPassing, set: setRequireTestsPassing, locked: isProductionPolicy },
            { label: "Require a signed commit (verified by GitHub)", checked: requireSignedCommits, set: setRequireSignedCommits },
            { label: "Require an approver who didn't write, commit or open the change", checked: requireIndependentApprover, set: setRequireIndependentApprover },
            { label: "Changes written by AI coding agents need an approver who didn't direct or write them", checked: requireHumanReviewForAgentChanges, set: setRequireHumanReviewForAgentChanges },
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
            <span className="mb-1 block text-[12px] text-zinc-500">Checks that count as tests (comma separated, exactly as GitHub shows them; empty = every check on the commit)</span>
            <input data-help-id="settings.workspace.branch-policy-required-checks" value={requiredChecksText} onChange={(event) => setRequiredChecksText(event.target.value)} placeholder="unit-tests, Secret and dependency scans" spellCheck={false} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25" />
          </label>
        )}
        <label className="block">
          <span className="mb-1 block text-[12px] text-zinc-500">Promote only after a successful deploy in</span>
          <select data-help-id="settings.workspace.branch-policy-prior-environment" value={requirePromotionFromEnvironmentId} onChange={(event) => setRequirePromotionFromEnvironmentId(event.target.value)} className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25">
            <option value="">No prior environment required</option>
            {environments.filter((candidate) => candidate.id !== environmentId).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name} · {candidate.tier}</option>)}
          </select>
          {isProductionPolicy && productionPolicyGaps(requirePromotionFromEnvironmentId, requirePrLink, requireTestsPassing) && <span className="mt-1 block text-[12px] text-amber-300">{productionPolicyGaps(requirePromotionFromEnvironmentId, requirePrLink, requireTestsPassing)}</span>}
        </label>
        <div className="flex items-center gap-3">
          <button data-help-id="settings.workspace.branch-policy-create" type="button" onClick={() => void create()} disabled={busy || policyBlockers.length > 0} aria-describedby={policyBlockers.length ? "branch-policy-add-hint" : undefined} className="btn-primary">
            {busy ? "Saving…" : "Add policy"}
          </button>
          {policyBlockers.length > 0 && <span id="branch-policy-add-hint" role="status" className="text-[12px] text-amber-300">{policyBlockers.join(" ")}</span>}
        </div>
        {error && <SettingsNotice text={error} />}
      </div>
    </Group>
  );
}

function LabeledInput({ label, placeholder, value, onChange, disabled = false }: { label: string; placeholder?: string; value: string; onChange: (value: string) => void; disabled?: boolean }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[12px] text-zinc-500">{label}</span>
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
      <span className="mb-1 block text-[12px] text-zinc-500">{label}</span>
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
  /** True once a status read has finished for this workspace, so a failed read never looks like it is still loading. */
  const [statusChecked, setStatusChecked] = useState(false);
  const [integrationPage, setIntegrationPage] = useState<IntegrationPage>("connections");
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
  const [connectionNoteFor, setConnectionNoteFor] = useState<"github" | "slack" | "teams" | "linear" | null>(null);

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
      setRefreshNote(!statusAvailable ? "V19 couldn't reach the service to check these connections."
        : !healthAvailable ? "Connection diagnostics couldn't be checked." : null);
    } catch {
      if (owned()) {verifiedIntegrationContext.current = null; setIntegrationStatus(null); setHealth(null); setRefreshNote("V19 couldn't reach the service to check these connections.");}
    } finally {
      clearTimeout(timer);
      if (integrationMounted.current && generation === integrationGeneration.current) { setRefreshing(false); setStatusChecked(true); }
    }
  }, []);

  useEffect(() => {
    integrationMounted.current = true;
    const initialLoad = window.setTimeout(() => { void loadCloudConnections(); }, 0);
    const unsubscribe = desktopClient.subscribeContext(() => {
      integrationActionEpoch.current++; verifiedIntegrationContext.current = null;
      setIntegrationStatus(null); setStatusChecked(false); setHealth(null); setRefreshNote(null); setConnectionNote(null);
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

  /** The status read finished without an answer: say so instead of "Checking" or "Not connected". */
  const unreachable = !integrationStatus && statusChecked && !refreshing;
  const unknownState = unreachable ? "Couldn't check" : "Checking…";
  const unknownDetail = "V19 couldn't reach the service to confirm this connection.";
  const cloudConnections = integrationStatus?.cloud ?? null;
  const github = integrationStatus?.github ?? null;
  const collaboration = integrationStatus?.collaboration ?? null;
  const cloudConnectedFor = (provider: "aws" | "azure" | "gcp") =>
    cloudConnections?.some(connection => connection.provider === provider && (connection.status === "connected" || connection.status === "read_only_connected")) ?? false;
  const connectedCloudCount = cloudConnections?.filter(connection => connection.status === "connected").length ?? 0;
  const readOnlyCloudCount = cloudConnections?.filter(connection => connection.status === "read_only_connected").length ?? 0;
  const cloudState = cloudConnections
    ? [connectedCloudCount ? `${connectedCloudCount} verified` : "", readOnlyCloudCount ? `${readOnlyCloudCount} read-only connected` : ""].filter(Boolean).join(" · ") || (cloudConnections.some(connection => connection.status === "unavailable") ? "Status unavailable" : "Not connected")
    : unknownState;
  const cloudDetail = cloudConnections
    ? cloudConnections.map((connection) => `${connection.provider.toUpperCase()} ${sentenceCase(connection.status).toLowerCase()}`).join(" · ")
    : unreachable ? unknownDetail : "Loading the service-verified state for AWS, Azure, and Google Cloud.";
  const githubState = github
    ? github.status === "installation_recorded" ? "One step left" : formatConnectorState(github.status)
    : unknownState;
  const githubDetail = github
    ? github.status === "validated_read_only"
      ? `GitHub App access was verified with a scoped, read-only request. ${github.repositorySelection === "all" ? "All-repository" : "Selected-repository"} scope remains managed by GitHub.`
      : github.status === "installation_recorded"
      ? `GitHub App consent and ${github.repositorySelection === "all" ? "all-repository" : "selected-repository"} scope were recorded. One more step: press Finish connection to run a harmless read-only check; access isn't shown as verified until it succeeds.`
      : github.status === "validation_overdue"
      ? `GitHub App access was validated previously, but that verification is more than 24 hours old. Run the harmless read-only validation again before relying on it for release evidence.`
      : github.status === "unavailable"
      ? "The saved GitHub App status could not be verified. Refresh to check the workspace connection."
      : "No active GitHub App installation is recorded for this workspace. Connect in the browser to choose repository scope."
    : unreachable ? unknownDetail : "Loading the service-verified GitHub App state.";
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
    setConnectionNote(null); setConnectionNoteFor(provider);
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
    // The banner above the tabs carries the one Try again; repeating it on every row adds noise.
    if (!integrationStatus && unreachable) return null;
    if (!integrationStatus || status === "unavailable") return <button data-help-id="settings.workspace.connection-status-unavailable" type="button" disabled className="btn-secondary">{refreshing ? "Checking…" : "Status unavailable"}</button>;
    if (integrationStatus.configuration?.[provider] === false) return <div className="shrink-0 text-right"><button data-help-id="settings.workspace.connection-configuration-unavailable" type="button" disabled aria-label={`Connect ${provider}`} title="The service connection is not configured." className="btn-secondary">Connect</button><p className="mt-1 text-[12px] text-zinc-500">Not connected · not offered on this V19 service yet</p></div>;
    if(validationRecovery.split(',').includes(provider))return <div className="flex flex-wrap gap-2"><button data-help-id="settings.workspace.connection-status-reload" type="button" disabled={refreshing} className="btn-secondary" aria-label={`Reload ${provider==='teams'?'Teams':'Slack'} status`} onClick={()=>void loadCloudConnections()}>Reload status</button><WebButton href="/account/integrations" label="Review consent" /></div>;
    if (canValidate) return <button data-help-id="settings.workspace.connection-validate" type="button" disabled={validating} onClick={() => void validate()} className="btn-primary disabled:opacity-50">{validating ? "Checking access…" : status === "validation_overdue" ? "Revalidate now" : "Finish connection"}</button>;
    if (status === "active" || status === "validated_read_only") return <WebButton href="/account/integrations" label="Manage" />;
    return <button data-help-id="settings.workspace.connection-consent-open" type="button" disabled={connectingProvider !== null} onClick={() => void connectProvider(provider)} className="btn-primary disabled:opacity-50">{connectingProvider === provider ? "Opening…" : "Connect ↗"}</button>;
  };

  // Feedback lands on the row the person just pressed, not under the list.
  const rowNote = (provider: "github" | "slack" | "teams" | "linear", validation: string | null) =>
    [connectionNoteFor === provider ? connectionNote : null, validation].filter(Boolean).join(" ") || null;

  return <div>
    <SectionHeading title="Integration Center" detail="Connect the systems that already run your releases. Each connection shows as connected only after V19 checks it on the server." />
    {refreshNote && <div role="alert" className="read-notice mb-4"><span aria-hidden="true" className="read-notice-dot" /><p>{refreshNote}</p><button data-help-id="settings.workspace.connections-retry" type="button" disabled={refreshing} onClick={() => void loadCloudConnections()} className="read-notice-retry">{refreshing ? "Checking…" : "Try again"}</button></div>}
    <PageTabs idPrefix="settings-integrations" label="Integration pages" tabs={integrationPages} current={integrationPage} onChange={setIntegrationPage} className="studio-settings-page-tabs" />
    <PageTabPanel tabsPrefix="settings-integrations" id="connections" current={integrationPage} className="studio-settings-section-panel">
    <p className="mb-4 text-xs leading-5 text-zinc-500">Connect in your browser, then come back: status refreshes when this window is focused again.</p>
    <div className="space-y-3">
      <IntegrationRow name="GitHub" group="Source control" detail={githubDetail} state={githubState} tone={github?.status === "validation_overdue" || unreachable ? "attention" : undefined} action={providerAction("github", github?.status ?? "not_connected", github?.status === "installation_recorded" || github?.status === "validation_overdue", validatingGitHub, validateGitHub)} note={rowNote("github", githubValidationNote)} />
      <IntegrationRow name="Slack" group="Collaboration" detail="Release notifications with channels:read and chat:write. Consent is not active access until V19 validates the token server-side." state={integrationStatus ? formatConnectorState(providerStatus("slack")) : unknownState} tone={unreachable ? "attention" : undefined} action={providerAction("slack", providerStatus("slack"), slackCanValidate, validatingSlack, validateSlack)} note={rowNote("slack", slackValidationNote)} />
      <IntegrationRow name="Microsoft Teams" group="Collaboration" detail="Verifies Microsoft workspace identity with PKCE. Message permissions remain separately gated." state={integrationStatus ? formatConnectorState(providerStatus("teams")) : unknownState} tone={unreachable ? "attention" : undefined} action={providerAction("teams", providerStatus("teams"), teamsCanValidate, validatingTeams, validateTeams)} note={rowNote("teams", teamsValidationNote)} />
      <OutlookIntegrationCard />
      <IntegrationRow name="Linear" group="Work management" detail="Governed issue delegation with read and issues:create scopes, short-lived tokens, and automatic refresh rotation." state={integrationStatus ? formatConnectorState(providerStatus("linear")) : unknownState} tone={unreachable ? "attention" : undefined} action={providerAction("linear", providerStatus("linear"), linearCanValidate, validatingLinear, validateLinear)} note={rowNote("linear", linearValidationNote)} />
    </div>
    </PageTabPanel>
    <PageTabPanel tabsPrefix="settings-integrations" id="signals" current={integrationPage} className="studio-settings-section-panel">
      <SignalProviderConnections />
    </PageTabPanel>
    <PageTabPanel tabsPrefix="settings-integrations" id="cloud" current={integrationPage} className="studio-settings-section-panel">
    <p className="mb-4 text-xs leading-5 text-zinc-500">Cloud connections are read-only; deployment access stays separately governed.</p>
    <div className="space-y-3">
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
    <div className="mt-4 grid gap-3"><AwsGuidedConnection identity={identity} connectedElsewhere={cloudConnectedFor("aws")} /><AzureGuidedConnection identity={identity} /><GcpGuidedConnection identity={identity} connectedElsewhere={cloudConnectedFor("gcp")} /></div>
    <Disclosure className="mt-4 rounded-lg border border-white/10 bg-white/1.5 p-4" buttonClassName="text-sm font-medium text-zinc-200" label={<>Advanced cloud account connections <span className="ml-2 text-xs font-normal text-zinc-500">AWS and Azure · read-only</span></>}>
      <div className="mt-4"><AwsReadOnlyEnrollment identity={identity} /><AzureReadOnlyEnrollment identity={identity} /></div>
    </Disclosure>
    </PageTabPanel>
    <p className="mt-4 text-xs leading-5 text-zinc-500">Approve only the workspace and access you intend to connect. Consent alone does not mark a connection verified.</p>
    <Disclosure className="mt-3 rounded-xl border border-white/[0.07] bg-white/2.5 p-4" buttonClassName="text-sm text-zinc-200" label="Connection diagnostics">
      <p className="mt-1 text-xs leading-5 text-zinc-500">
        {health
          ? `${sentenceCase(health.status)} · ${health.summary.healthy} healthy · ${health.summary.degraded} needs attention · ${health.summary.preview} not yet live.`
          : statusChecked && !refreshing ? "Connection health couldn't be checked. Try again with Refresh verified status." : "Checking the read-only health of connected-system foundations."}
      </p>
      <p className="mt-2 text-[12px] text-zinc-400">This is integration health only. Production release observation remains unavailable until an observability connection is verified.</p>
    </Disclosure>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <WebButton href="/account/integrations" label="Manage connections" />
      <button data-help-id="settings.workspace.connections-refresh" type="button" onClick={() => void loadCloudConnections()} disabled={refreshing} className="btn-secondary">
        {refreshing ? "Checking…" : "Refresh verified status"}
      </button>
    </div>
  </div>;
}

type PreferenceSectionProps = { prefs: DesktopPreferences | null; preferencesLocked: boolean; onSave: (prefs: DesktopPreferences) => Promise<void> };
type Option = { value: string; label: string };

function SectionHeading({ title, detail }: { title: string; detail: string }) { return <div className="settings-section-heading mb-6"><h2 className="text-lg font-semibold tracking-tight text-white">{title}</h2><p className="mt-1.5 max-w-2xl text-sm leading-6 text-zinc-500">{detail}</p></div>; }
function Group({ label, children }: { label: string; children: ReactNode }) { return <section className="settings-group mb-6"><p className="settings-group-label mb-2 text-xs text-zinc-500">{label}</p><div className="settings-group-body overflow-hidden rounded-lg border border-white/5 bg-white/1.5">{children}</div></section>; }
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
  return <div className="flex items-start justify-between gap-8 border-b border-white/4.5 px-4 py-3 last:border-b-0" data-update={state.kind}>
    <span className="text-sm text-zinc-400">Latest published</span>
    <span className="inline-flex items-center gap-2 text-right font-mono text-xs text-zinc-200">
      {state.kind === "current" && <StatusIconChip tone="green" shape="success" size={11}/>}
      {state.kind === "available" && <StatusIconChip tone="blue" shape="waiting" size={11}/>}
      {value}
    </span>
  </div>;
}

function InfoRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) { return <div className="flex items-start justify-between gap-8 border-b border-white/4.5 px-4 py-3 last:border-b-0"><span className="text-sm text-zinc-400">{label}</span><span className={`max-w-[65%] break-all text-right text-sm text-zinc-200 ${mono ? "font-mono text-xs" : ""}`}>{value}</span></div>; }
/** `local` marks a preference that is stored on this computer only (never sent to the workspace). */
/** A calm notice for a failed save or read: neutral row, red dot, optional Try again. Never a loose red line. */
function SettingsNotice({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return <div role="alert" data-tone="danger" className="read-notice"><span aria-hidden="true" className="read-notice-dot" /><p>{text}</p>{onRetry && <button type="button" onClick={onRetry} className="read-notice-retry">Try again</button>}</div>;
}

function ActionRow({ title, detail, action, local }: { title: string; detail: string; action: ReactNode; local?: boolean }) { return <div className="settings-row flex items-center gap-4 border-b border-white/4.5 px-4 py-3 last:border-b-0"><div className="min-w-0 flex-1"><p className="settings-row-title text-sm text-zinc-200">{title}{local && <span className="settings-row-badge">This computer</span>}</p><p className="mt-1 text-xs leading-5 text-zinc-500">{detail}</p></div>{action}</div>; }
function ToggleRow({ title, detail, enabled, disabled, onToggle, action }: { title: string; detail: string; enabled: boolean; disabled: boolean; onToggle: () => void; action?: ReactNode }) { return <ActionRow local title={title} detail={detail} action={<div className="flex items-center gap-3">{action}<button data-help-id="settings.workspace.preference-toggle" type="button" role="switch" aria-checked={enabled} aria-label={title} disabled={disabled} onClick={onToggle} className={`relative h-6 w-11 shrink-0 rounded-full transition ${enabled ? "bg-emerald-600" : "bg-zinc-700"} disabled:opacity-50`}><span className={`absolute left-1 top-1 h-4 w-4 rounded-full bg-white transition-transform ${enabled ? "translate-x-5" : "translate-x-0"}`} /></button></div>} />; }
function SelectRow({ title, detail, value, disabled, options, onChange }: { title: string; detail: string; value: string; disabled: boolean; options: Option[]; onChange: (value: string) => void }) { return <ActionRow local title={title} detail={detail} action={<select data-help-id="settings.workspace.preference-select" aria-label={title} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="rounded-lg border border-white/10 bg-axiom-surface px-3 py-2 text-xs text-zinc-200 outline-hidden disabled:opacity-50">{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>} />; }
function LockedRow({ title, detail }: { title: string; detail: string }) { return <ActionRow title={title} detail={detail} action={<span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 text-[12px] text-emerald-300"><LockKeyhole className="h-3 w-3" />Always on</span>} />; }
function Notice({ title, detail }: { title: string; detail: string }) { return <div className="mb-6 rounded-lg border border-white/15 bg-white/4 p-4"><p className="text-sm font-medium text-zinc-100">{title}</p><p className="mt-2 text-xs leading-5 text-zinc-400">{detail}</p></div>; }
function SummaryCard({ label, value, detail }: { label: string; value: string; detail: string }) { return <div className="rounded-lg border border-white/5 bg-white/1.5 p-4"><p className="text-xs text-zinc-500">{label}</p><p className="mt-2 text-2xl font-semibold first-letter:uppercase">{value}</p><p className="mt-2 text-sm text-zinc-500">{detail}</p></div>; }
const formatConnectorState = connectionStatusLabel;
function IntegrationRow({ name, group, detail, state, action, tone, note }: { name: string; group: string; detail: string; state: string; action?: ReactNode; tone?: "attention"; note?: string | null }) {
  const connected = isVerifiedIntegrationStatus(state);
  const stateClass = tone === "attention"
    ? "border-white/10 bg-white/4 text-zinc-200"
    : connected ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-200" : "border-white/20 bg-white/10 text-zinc-200";
  const provider = ({GitHub:"github",Slack:"slack","Microsoft Teams":"teams",Linear:"linear"} as Record<string,CatalogProvider>)[name];
  const cloudGroup=name==="AWS, Azure & Google Cloud";
  return <div className="flex flex-wrap items-center gap-3 rounded-lg border border-white/5 bg-white/1.5 px-4 py-3"><span className={`flex h-8 shrink-0 items-center justify-center rounded-lg border border-white/5 bg-black/20 text-zinc-300 ${cloudGroup?"px-2":"w-8"}`}>{cloudGroup?<ProviderLogoGroup providers={["aws","azure","gcp"]}/>:provider?<ProviderLogo provider={provider}/>:<Link2 className="h-4 w-4" />}</span><div className="min-w-[140px] flex-1"><p className="text-[11px] uppercase tracking-[0.14em] text-zinc-400">{group}</p><p className="mt-0.5 text-sm text-zinc-200">{name}</p><p className="mt-1 text-xs leading-5 text-zinc-500">{detail}</p></div><div className="flex flex-wrap items-center gap-2"><span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[12px] ${stateClass}`}>{tone === "attention" && <span aria-hidden="true" className="read-notice-dot" />}{state}</span>{action}</div>{note && <p role="status" className="integration-row-note">{note}</p>}</div>;
}
function WebButton({ href, label, standalone = false }: { href: string; label: string; standalone?: boolean }) { return <button data-help-id="settings.workspace.browser-handoff" type="button" onClick={() => void openCockpitPage(href)} className={`${standalone ? "mt-1" : ""} inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 hover:bg-white/6`}>{label}<ChevronRight className="h-3.5 w-3.5" /></button>; }
