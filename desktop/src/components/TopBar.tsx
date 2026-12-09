import {useEffect, useRef} from "react";
import { useTabIndicator } from "../lib/useTabIndicator";
import { workspaceLabel } from "../lib/workspaceLabel";
import {Bell, BookOpen, Bookmark, GitCompareArrows, CircleHelp, Command, GitBranch, House, Layers, LayoutGrid, LifeBuoy, LogOut, Menu, Search, Settings, Sparkles, Ticket, UserRound, Zap} from "lucide-react";
import {useDismissibleDetails} from "../lib/useDismissibleDetails";
import type { CustomerView, View } from "../App";
import type { VerifiedDesktopIdentity } from "../lib/desktopClient";
import { needsYouKnown, type NeedsYouCounts } from "../lib/needsYouCounts";
import type { NavigationIntent } from "../lib/navigationIntent";
import type { DesktopUsageRead } from "../lib/useDesktopUsage";
import { CUSTOMER_NAVIGATION } from "../lib/customerNavigation";
import { DESKTOP_VERSION } from "../lib/desktopMetadata";
import { needsYouBadges } from "../lib/needsYouBadges";
import { V19HelperOrb } from "./V19HelperOrb";
import { HELPER_NAME } from "../../../lib/v19Helper/helperKernel";

const VIEW_TITLES: Partial<Record<View, { title: string; subtitle: string }>> = {
  "axiom-bot": { title: "Runbooks", subtitle: "Reusable instructions saved in your workspace" },
  agent: { title: "Agent", subtitle: "Work with code, local files and research" },
  "deployment-requests": { title: "Deployments", subtitle: "Scope, evidence and approvals for delivery" },
  tickets: { title: "Tickets", subtitle: "Recorded incidents and change tickets" },
  changes: { title: "Changes", subtitle: "Production changes nobody approved" },
  "airflow-automation": { title: "Batches", subtitle: "Monitor Airflow workflows and review batch operations" },
  "repository-workspace": { title: "Repositories", subtitle: "Connect and govern the source behind every release" },
  "plugins-skills": { title: "Apps & Skills", subtitle: "Connected apps and reusable skills" },
  docs: { title: "Documentation", subtitle: "Guides, how-tos and reference" },
  settings: { title: "Settings", subtitle: "Workspace, team, security and your preferences" },
};

const TAB_ICONS: Record<CustomerView, typeof House> = {
  agent: Sparkles, "axiom-bot": Bookmark, "deployment-requests": Layers, tickets: Ticket, changes: GitCompareArrows, "airflow-automation": LayoutGrid,
  "repository-workspace": GitBranch, "plugins-skills": Zap, docs: BookOpen, settings: Settings,
};

/**
 * The tab row under the top bar, in the same order as the menu: Home, the workspace and resources
 * groups, then Settings last (like a repository's Settings tab). Documentation lives behind the help
 * button and in the menu, so the row stays short enough for the smallest window.
 */
type TabItem = { id: CustomerView; label: string; title?: string };
const groupItems = (kind: "deployment" | "workspace" | "utility"): TabItem[] =>
  CUSTOMER_NAVIGATION.filter(group => group.kind === kind).flatMap(group => [...group.items] as TabItem[]);
export const WORKSPACE_TABS: readonly TabItem[] = [
  ...groupItems("deployment"), ...groupItems("workspace"), ...groupItems("utility").filter(item => item.id === "settings"),
];

const creditAmount = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function TopBar({ activeView, identity, onOpenCommands, onToggleSplit, splitActive = false, welcome = false, onOpenHelp, onOpenMenu, menuOpen = false, onNavigate, onOpenWelcome, needsYou, onOpenNeedsYou, usage, onOpenUsage, onSignOut, helper }: {
  /** The V19 AI launcher, docked here so it never covers a page's own buttons. */
  helper?: { open: boolean; pageLabel: string; onToggle: () => void };
  activeView: View; identity: VerifiedDesktopIdentity; onOpenCommands?: () => void; onToggleSplit?: () => void; splitActive?: boolean; welcome?: boolean; onOpenHelp?: () => void;
  onOpenMenu?: () => void; menuOpen?: boolean; onNavigate?: (view: CustomerView) => void; onOpenWelcome?: () => void;
  needsYou?: NeedsYouCounts; onOpenNeedsYou?: (intent: NavigationIntent) => void; usage?: DesktopUsageRead; onOpenUsage?: (button: HTMLButtonElement) => void; onSignOut?: () => void;
}) {
  const meta = welcome ? {title: "Home", subtitle: "Build, operate and deliver"} : splitActive ? {title: "Engineering workspace", subtitle: "Code, research and plan with your Agent"} : VIEW_TITLES[activeView] ?? { title: "Deployment workspace", subtitle: "Unavailable surfaces are not part of customer navigation" };
  const workspace = identity.organizationId;
  const tabRow = useRef<HTMLElement>(null);
  const indicator = useTabIndicator(tabRow, JSON.stringify([welcome, splitActive, activeView, !!onNavigate, needsYou]));
  const accessActive = identity.access.allowed;
  const accessLabel = accessActive ? "Access active" : "Access needs attention";
  const initials = identity.displayName?.trim().split(/\s+/u).slice(0, 2)
    .map(part => Array.from(part)[0]?.toLocaleUpperCase()).join("");
  const role = identity.role === "owner" ? "Workspace owner" : identity.role === "admin" ? "Administrator" : undefined;
  const accessDetails=useDismissibleDetails(),accessMenu=accessDetails.ref;
  const needsDetails=useDismissibleDetails(),needsMenu=needsDetails.ref;
  useEffect(()=>{
    if(accessMenu.current)accessMenu.current.open=false;
    if(needsMenu.current)needsMenu.current.open=false;
  },[activeView,workspace,welcome,splitActive]); // eslint-disable-line react-hooks/exhaustive-deps

  function closeMenus() {
    if (accessMenu.current) accessMenu.current.open = false;
    if (needsMenu.current) needsMenu.current.open = false;
  }

  // Needs you: what is waiting on this person across every screen, most urgent first.
  const needs = (["deployment-requests", "tickets", "changes", "airflow-automation", "settings"] as const).flatMap(view => needsYouBadges(view, needsYou))
    .sort((a, b) => (a.tone === "red" ? 0 : 1) - (b.tone === "red" ? 0 : 1));
  const needsTotal = needs.reduce((sum, badge) => sum + badge.count, 0);
  const needsKnown = !!needsYou && needsYouKnown(needsYou);
  const needsTone = needs[0]?.tone;
  const needsSummary = needsTotal ? `Needs you: ${plural(needsTotal, "item", "items")}` : "Nothing needs you";

  const allowance = usage?.usage?.billingSnapshot?.allowance;
  const available = allowance?.available ? allowance : null;
  const remainingPercent = available && available.poolCents > 0 ? Math.min(100, available.includedRemainingCents / available.poolCents * 100) : null;
  const low = remainingPercent !== null && remainingPercent <= 10;
  const usageStatus = available ? `${creditAmount.format(available.includedRemainingCents / 100)} available${low ? " · Low" : ""}`
    : usage?.loading ? "Checking balance…" : "Balance unavailable";

  return (
    <header className="workspace-topbar studio-topbar studio-topbar-stack">
      <div className="studio-topbar-row drag" data-tauri-drag-region>
        <div className="studio-topbar-start">
          {onOpenMenu && (
            <button type="button" className="studio-topbar-menu no-drag" aria-label="Open navigation menu" aria-haspopup="dialog" aria-expanded={menuOpen}
              aria-keyshortcuts="Meta+Backslash Control+Backslash" title="Menu (⌘\)" onClick={() => { closeMenus(); onOpenMenu(); }}>
              <Menu aria-hidden="true" size={16} />
            </button>
          )}
          {onOpenWelcome && (
            <button type="button" className="studio-topbar-brand no-drag" aria-label="V19 home" title={`V19 v${DESKTOP_VERSION}`} onClick={() => { closeMenus(); onOpenWelcome(); }}>
              <img src="/brand/v19-mark.svg" alt="" />
            </button>
          )}
          <div className="studio-breadcrumb" role="group" aria-label="Current view" title={meta.subtitle}>
            <span className="studio-breadcrumb-root truncate max-w-[220px]" title={identity.organizationId}>{workspaceLabel(identity)}</span>
            <span aria-hidden="true" className="studio-breadcrumb-root studio-breadcrumb-slash">/</span>
            <h2 className="truncate">{meta.title}</h2>
            <span className="workspace-topbar-description sr-only">{meta.subtitle}</span>
          </div>
        </div>
        <div className="workspace-header-actions studio-topbar-actions no-drag">
          {onOpenCommands && (
            <button
              type="button"
              className="workspace-header-button studio-command-search"
              onClick={() => { closeMenus(); onOpenCommands(); }}
              title="Command/Ctrl+K"
              aria-label="Search or run a command"
              aria-keyshortcuts="Meta+K Control+K Meta+Shift+P Control+Shift+P"
            >
              <Search aria-hidden="true" size={14} />
              <span>Search or run a command</span>
              <kbd aria-hidden="true">⌘ K</kbd>
            </button>
          )}
          {helper && <V19HelperOrb name={HELPER_NAME} pageLabel={helper.pageLabel} open={helper.open} onToggle={() => { closeMenus(); helper.onToggle(); }} />}
          {needsKnown && (
            <details ref={needsMenu} className="workspace-access studio-bell" onKeyDown={needsDetails.onKeyDown} onBlur={needsDetails.onBlur}>
              <summary className="workspace-header-button studio-topbar-icon" aria-label={needsSummary} title={needsSummary} data-tone={needsTone}>
                <Bell aria-hidden="true" size={15} />
                {needsTotal > 0 && <span aria-hidden="true" className="studio-needs-count" data-tone={needsTone}>{needsTotal > 99 ? "99+" : needsTotal}</span>}
              </summary>
              <div className="workspace-access-panel studio-access-panel studio-needs-panel" role="group" aria-label="Needs you">
                <p className="studio-menu-title">Needs you</p>
                {needs.length === 0 ? <p className="studio-menu-muted">Nothing is waiting on you. Failed deploys, approvals, tickets assigned to you and production changes nobody approved show here.</p> : (
                  <ul>
                    {needs.map(badge => (
                      <li key={badge.key}>
                        <button type="button" data-tone={badge.tone} onClick={() => { closeMenus(); if (onOpenNeedsYou) onOpenNeedsYou(badge.intent); else onNavigate?.(badge.intent.view); }}>
                          <span aria-hidden="true" className="studio-needs-dot" data-tone={badge.tone} />
                          <span>{badge.label[0].toLocaleUpperCase() + badge.label.slice(1)}</span>
                          <span className="studio-needs-open">Open</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </details>
          )}
          {onOpenHelp && (
            <button type="button" className="workspace-header-button studio-topbar-icon" aria-label="Documentation" title="Documentation and help" aria-current={!welcome && activeView === "docs" ? "page" : undefined} onClick={() => { closeMenus(); onOpenHelp(); }}>
              <CircleHelp aria-hidden="true" size={15} />
            </button>
          )}
          <details ref={accessMenu} className="workspace-access" onKeyDown={accessDetails.onKeyDown} onBlur={accessDetails.onBlur}>
            <summary className="workspace-header-button studio-profile" aria-label={`Workspace access: ${accessActive ? "active" : "needs attention"}`} title="Account and workspace access">
              <span aria-hidden="true">{initials || <UserRound size={15} />}</span>
            </summary>
            <div className="workspace-access-panel studio-access-panel studio-account-panel">
              {identity.displayName && <p className="text-sm font-medium text-zinc-100">{identity.displayName}{role && <span className="ml-2 text-xs font-normal text-zinc-400">{role}</span>}</p>}
              <p className={`${identity.displayName ? "mt-2 " : ""}text-xs font-medium text-zinc-200`}>{accessLabel}</p>
              <p className="mt-2 text-xs text-zinc-400">Current workspace</p>
              {identity.workspaceName && <p className="mt-1 text-xs text-zinc-200">{identity.workspaceName}</p>}
              <p className="mt-1 break-all text-xs text-zinc-400">{workspace}</p>
              <p className="mt-3 text-xs text-zinc-400">{identity.kind === "desktop_session" ? "Signed in on this computer" : "Signed in with an administrator key"}</p>
              <p className="mt-1 text-xs text-zinc-400">{accessActive ? "Service-verified workspace access" : "Workspace access requires attention"}</p>
              {usage && onOpenUsage && (
                <button type="button" className="studio-rail-account studio-rail-credits mt-3" aria-label={`AI credits, ${usageStatus}. Open Access and usage`} data-low={low || undefined}
                  onClick={event => { closeMenus(); onOpenUsage(event.currentTarget); }}>
                  <Sparkles aria-hidden="true" size={16} />
                  <span>
                    <strong>AI credits</strong>
                    <small>{usageStatus}</small>
                    {remainingPercent !== null && <span className="studio-rail-credits-track" aria-hidden="true"><span style={{ width: `${remainingPercent}%` }} /></span>}
                  </span>
                </button>
              )}
              <div className="studio-account-actions" role="group" aria-label="Account">
                {onToggleSplit && (
                  <button type="button" aria-pressed={splitActive} onClick={() => { closeMenus(); onToggleSplit(); }} title="Switch between focused chat and the editor workspace">
                    <Sparkles aria-hidden="true" size={14} />{splitActive ? "Single pane" : "Editor & Agent"}
                  </button>
                )}
                {onNavigate && <button type="button" aria-label="Account settings" onClick={() => { closeMenus(); onNavigate("settings"); }}><Settings aria-hidden="true" size={14} />Account and workspace settings</button>}
                {onNavigate && <button type="button" onClick={() => { closeMenus(); onNavigate("docs"); }}><LifeBuoy aria-hidden="true" size={14} />Help and docs</button>}
                {onOpenCommands && <button type="button" onClick={() => { closeMenus(); onOpenCommands(); }}><Command aria-hidden="true" size={14} />Command menu</button>}
                {onSignOut && <button type="button" onClick={() => { closeMenus(); onSignOut(); }}><LogOut aria-hidden="true" size={14} />Sign out</button>}
              </div>
            </div>
          </details>
        </div>
      </div>
      {onNavigate && (
        <nav ref={tabRow} aria-label="Workspace sections" className="studio-tabnav no-drag">
          {onOpenWelcome && (
            <button type="button" aria-current={welcome ? "page" : undefined} onClick={() => { closeMenus(); onOpenWelcome(); }}>
              <House aria-hidden="true" size={15} /><span>Home</span>
            </button>
          )}
          {WORKSPACE_TABS.map(tab => {
            const Icon = TAB_ICONS[tab.id];
            const badges = needsYouBadges(tab.id, needsYou);
            const count = badges.reduce((sum, badge) => sum + badge.count, 0);
            const summary = badges.map(badge => badge.label).join(", ");
            const current = !welcome && activeView === tab.id;
            return (
              <button key={tab.id} type="button" aria-current={current ? "page" : undefined} title={summary ? `${tab.title ?? tab.label} · ${summary}` : tab.title ?? tab.label}
                onClick={() => { closeMenus(); onNavigate(tab.id); }}>
                <Icon aria-hidden="true" size={15} /><span>{tab.label}</span>
                {count > 0 && <span className="studio-tab-count" data-tone={badges[0].tone}>{count > 99 ? "99+" : count}<span className="sr-only">: {summary}</span></span>}
              </button>
            );
          })}
          {indicator && <span aria-hidden="true" className="studio-tab-indicator" data-animate={indicator.animate || undefined}
            style={{ width: indicator.width, transform: `translateX(${indicator.left}px)` }} />}
        </nav>
      )}
    </header>
  );
}
