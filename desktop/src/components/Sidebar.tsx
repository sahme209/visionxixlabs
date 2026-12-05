import { Bookmark, PanelLeftClose, PanelLeftOpen, BookOpen, ChevronDown, Command, GitBranch, House, Layers, LayoutGrid, LifeBuoy, LogOut, MoreHorizontal, Settings, Sparkles, UserRound, Zap, Ticket } from "lucide-react";
import { workspaceLabel } from "../lib/workspaceLabel";
import { useEffect, useState, type ComponentType, type SVGProps } from "react";
import { useDismissibleDetails } from "../lib/useDismissibleDetails";
import type { VerifiedDesktopIdentity } from "../lib/desktopClient";
import type { CustomerView } from "../App";
import { CUSTOMER_NAVIGATION } from "../lib/customerNavigation";
import { DESKTOP_VERSION } from "../lib/desktopMetadata";
import type { DesktopUsageRead } from "../lib/useDesktopUsage";
import type { NeedsYouCounts } from "../lib/needsYouCounts";
import type { NavigationIntent } from "../lib/navigationIntent";

/** A "needs you" count shown beside a navigation item. Hidden when unknown or zero. */
interface NeedsYouBadge { key: string; count: number; label: string; tone: "amber" | "red"; intent: NavigationIntent }

export function needsYouBadges(view: CustomerView, counts?: NeedsYouCounts): NeedsYouBadge[] {
  if (!counts) return [];
  const badges: NeedsYouBadge[] = [];
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  // Most urgent first: the dot on the icon-only sidebar takes the first badge's colour and opens it.
  if (view === "deployment-requests" && counts.failedRuns) badges.push({ key: "failed", count: counts.failedRuns, tone: "red",
    label: plural(counts.failedRuns, "failed deploy in the last day", "failed deploys in the last day"), intent: { view, filter: "failed_runs" } });
  if (view === "deployment-requests" && counts.approvals) badges.push({ key: "approvals", count: counts.approvals, tone: "amber",
    label: plural(counts.approvals, "approval waiting on you", "approvals waiting on you"), intent: { view, filter: "approvals_waiting" } });
  if (view === "tickets" && counts.tickets) badges.push({ key: "tickets", count: counts.tickets, tone: "amber",
    label: plural(counts.tickets, "open ticket assigned to you", "open tickets assigned to you"), intent: { view, filter: "assigned_to_me" } });
  return badges;
}

interface NavItem {
  id: CustomerView;
  label: string;
  title?: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
}

interface NavGroup {
  kind: "deployment" | "workspace" | "utility";
  label: string;
  items: NavItem[];
  defaultCollapsed?: boolean;
}

const customerIcons: Record<(typeof CUSTOMER_NAVIGATION)[number]["items"][number]["id"], ComponentType<SVGProps<SVGSVGElement>>> = {
  agent: Sparkles, "axiom-bot": Bookmark, "deployment-requests": Layers, tickets: Ticket, "airflow-automation": LayoutGrid,
  "repository-workspace": GitBranch, "plugins-skills": Zap, docs: BookOpen, settings: Settings,
};
export const CUSTOMER_NAV_GROUPS: NavGroup[] = CUSTOMER_NAVIGATION.map(group => ({
  ...group, items: group.items.map(item => ({ ...item, Icon: customerIcons[item.id] })),
}));

const toggleShortcut = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent) ? "⌘\\" : "Ctrl+\\";
const creditAmount = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function Sidebar({ activeView, onNavigate, onOpenWelcome, homeVisible = false, compact = false, onToggleCompact, identity, usage, onOpenUsage, onOpenCommands, onSignOut, needsYou, onOpenNeedsYou }: { activeView: CustomerView; onNavigate: (view: CustomerView) => void; onOpenWelcome?: () => void; homeVisible?: boolean; compact?: boolean; onToggleCompact?: () => void; identity?: VerifiedDesktopIdentity; usage?: DesktopUsageRead; onOpenUsage?: (button: HTMLButtonElement) => void; onOpenCommands?: () => void; onSignOut?: () => void; needsYou?: NeedsYouCounts; onOpenNeedsYou?: (intent: NavigationIntent) => void }) {
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(CUSTOMER_NAV_GROUPS.map((group) => [
      group.kind,
      !group.defaultCollapsed || group.items.some((item) => item.id === activeView),
    ])),
  );

  useEffect(() => {
    const group = homeVisible ? "deployment" : CUSTOMER_NAV_GROUPS.find(item => item.items.some(entry => entry.id === activeView))?.kind;
    if (group && group !== "utility") setOpenGroups(current => current[group] === false ? {...current, [group]: true} : current);
  }, [activeView, homeVisible]);

  const workspaceDetails = useDismissibleDetails();
  const accountDetails = useDismissibleDetails();
  const closeAccountMenu = () => accountDetails.ref.current?.removeAttribute("open");
  const account = identity?.displayName?.trim() || "Current account";
  const workspaceRole = identity?.role === "owner" ? "Workspace owner" : identity?.role === "admin" ? "Administrator" : "Account settings";
  const allowance = usage?.usage?.billingSnapshot?.allowance;
  const available = allowance?.available ? allowance : null;
  const remainingPercent = available && available.poolCents > 0
    ? Math.min(100, available.includedRemainingCents / available.poolCents * 100) : null;
  const low = remainingPercent !== null && remainingPercent <= 10;
  const usageStatus = available
    ? `${creditAmount.format(available.includedRemainingCents / 100)} available${low ? " · Low" : ""}`
    : usage?.loading ? "Checking balance…" : "Balance unavailable";

  return (
    <aside className={`${compact ? "w-16 shrink-0" : "w-[212px]"} studio-rail flex flex-col border-r`} data-tauri-drag-region>
      <div className={`studio-rail-brand h-[54px] shrink-0 flex items-center ${compact ? "px-3" : "px-[22px]"} border-b`} data-tauri-drag-region>
        <button type="button" aria-label="V19 home" title={`V19 v${DESKTOP_VERSION}`} onClick={onOpenWelcome} className="no-drag flex items-center gap-2.5 rounded-md text-left focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-zinc-400">
          <img src="/brand/v19-mark.svg" alt="" className="h-[29px] w-8 shrink-0 object-contain" />
          {!compact && <span className="studio-brand-name">V19</span>}
        </button>
        {onToggleCompact && !compact && <button type="button" onClick={onToggleCompact} aria-label="Collapse sidebar" aria-keyshortcuts="Meta+Backslash Control+Backslash" title={`Collapse sidebar (${toggleShortcut})`}
          className="studio-rail-toggle no-drag ml-auto"><PanelLeftClose aria-hidden="true" size={16} /></button>}
      </div>
      {onToggleCompact && compact && <button type="button" onClick={onToggleCompact} aria-label="Expand sidebar" aria-keyshortcuts="Meta+Backslash Control+Backslash" title={`Expand sidebar (${toggleShortcut})`}
        className="studio-rail-toggle no-drag mx-auto mt-2"><PanelLeftOpen aria-hidden="true" size={16} /></button>}
      {!compact && identity && (
        <details className="studio-rail-workspace" ref={workspaceDetails.ref} onKeyDown={workspaceDetails.onKeyDown} onBlur={workspaceDetails.onBlur}>
          <summary aria-label="Current workspace"><Layers aria-hidden="true" size={16} /><span className="truncate">{workspaceLabel(identity)}</span><ChevronDown aria-hidden="true" size={13} /></summary>
          <div className="studio-rail-workspace-context">
            {identity.workspaceName && <p className="mb-2 text-sm text-white">{identity.workspaceName}</p>}
            <p className="text-xs text-zinc-400">Workspace ID</p>
            <p className="mt-1 break-all text-xs">{identity.organizationId}</p>
            <p className="mt-3 text-xs text-zinc-400">{identity.access.allowed ? "Access verified" : "Access needs attention"}</p>
          </div>
        </details>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto">
      <nav aria-label="V19 workspace" className={`flex-1 ${compact ? "px-2" : "px-3"} studio-rail-nav no-drag`}>
        {CUSTOMER_NAV_GROUPS.filter(group => group.kind !== "utility").map((group) => {
          const isOpen = compact || openGroups[group.kind] !== false;
          const panelId = `sidebar-group-${group.kind}`;
          return (
            <div key={group.kind}>
              {!compact && <button type="button" aria-expanded={isOpen} aria-controls={panelId} onClick={() => setOpenGroups((current) => ({ ...current, [group.kind]: !isOpen }))} className="flex items-center justify-between gap-1.5 px-3 mb-3 w-full text-left group hover:text-zinc-300">
                <span className="studio-rail-eyebrow text-zinc-500 group-hover:text-zinc-300 transition-colors">{group.label}</span>
                <span aria-hidden className={`text-[8px] text-zinc-500 transition-transform ${isOpen ? "rotate-0" : "-rotate-90"}`}>▼</span>
              </button>}
              <div id={panelId} hidden={!isOpen} className={isOpen ? "studio-rail-rows" : undefined}>
                {group.kind === "deployment" && onOpenWelcome && (
                  <button type="button" title="Home" onClick={onOpenWelcome} aria-current={homeVisible ? "page" : undefined} className="sidebar-item w-full">
                    <House aria-hidden="true" className="h-4 w-4 shrink-0" />
                    <span className={compact ? "sr-only" : undefined}>Home</span>
                  </button>
                )}
                {group.items.map((item) => {
                  const isActive = !homeVisible && activeView === item.id;
                  const badges = needsYouBadges(item.id, needsYou);
                  const summary = badges.map(badge => badge.label).join(", ");
                  const urgent = badges[0];
                  // Icon-only: the dot is the only signal, so the icon opens exactly what it points at.
                  const open = () => compact && urgent ? (onOpenNeedsYou ? onOpenNeedsYou(urgent.intent) : onNavigate(item.id)) : onNavigate(item.id);
                  const title = summary ? `${item.title ?? item.label} · ${summary}${compact ? ". Click to open it." : ""}` : item.title ?? item.label;
                  const button = (
                    <button title={title} key={item.id} type="button" aria-current={isActive ? "page" : undefined} onClick={open} className="sidebar-item w-full">
                      <span className="studio-rail-icon"><item.Icon aria-hidden className="h-4 w-4 shrink-0" />{compact && urgent && <span aria-hidden="true" className="studio-rail-dot" data-tone={urgent.tone} />}</span>
                      <span className={compact ? "sr-only" : undefined}>{item.label}</span>
                      {compact && summary && <span className="sr-only">, {summary}</span>}
                    </button>
                  );
                  if (compact || badges.length === 0) return button;
                  return (
                    <div key={item.id} className="studio-rail-item-row">
                      {button}
                      <span className="studio-rail-badges">
                        {badges.map(badge => <button key={badge.key} type="button" className="studio-rail-badge" data-tone={badge.tone} aria-label={`${badge.label}. Open ${item.label}`} title={badge.label}
                          onClick={() => onOpenNeedsYou ? onOpenNeedsYou(badge.intent) : onNavigate(item.id)}>{badge.count > 99 ? "99+" : badge.count}</button>)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <nav aria-label="Workspace utilities" className={`${compact ? "px-2" : "px-3"} studio-rail-utilities studio-rail-rows no-drag`}>
        {CUSTOMER_NAV_GROUPS.filter(group => group.kind === "utility").flatMap(group => group.items).map(item => (
          <button key={item.id} title={item.title ?? item.label} type="button" aria-current={!homeVisible && activeView === item.id ? "page" : undefined} onClick={() => onNavigate(item.id)} className="sidebar-item w-full">
            <item.Icon aria-hidden className="h-4 w-4 shrink-0" /><span className={compact ? "sr-only" : undefined}>{item.label}</span>
          </button>
        ))}
      </nav>
      </div>
      <div className={`${compact ? "px-0" : "px-3"} studio-rail-profile py-3 border-t border-white/6`}>
        {identity && !compact && usage && onOpenUsage && (
          <button type="button" className="studio-rail-account studio-rail-credits"
            aria-label={`AI credits, ${usageStatus}. Open Access and usage`}
            data-low={low || undefined} onClick={event => onOpenUsage(event.currentTarget)}>
            <Sparkles aria-hidden="true" size={16} />
            <span>
              <strong>AI credits</strong>
              <small>{usageStatus}</small>
              {remainingPercent !== null && (
                <span className="studio-rail-credits-track" aria-hidden="true">
                  <span style={{ width: `${remainingPercent}%` }} />
                </span>
              )}
            </span>
          </button>
        )}
        {identity ? (
          <details className="studio-rail-account-menu" ref={accountDetails.ref} onKeyDown={accountDetails.onKeyDown} onBlur={accountDetails.onBlur}>
            <summary className="studio-rail-account" aria-label={`Account menu for ${account}`}>
              <UserRound aria-hidden="true" size={16} />
              {!compact && <><span><strong>{account}</strong><small>{workspaceRole}</small></span><MoreHorizontal aria-hidden="true" size={16} /></>}
            </summary>
            <div className="studio-rail-account-popover" role="group" aria-label="Account">
              <button type="button" aria-label="Account settings" onClick={() => { closeAccountMenu(); onNavigate("settings"); }}><Settings aria-hidden="true" size={14} />Account and workspace settings</button>
              <button type="button" onClick={() => { closeAccountMenu(); onNavigate("docs"); }}><LifeBuoy aria-hidden="true" size={14} />Help and docs</button>
              {onOpenCommands && <button type="button" onClick={() => { closeAccountMenu(); onOpenCommands(); }}><Command aria-hidden="true" size={14} />Command menu</button>}
              {onSignOut && <button type="button" onClick={() => { closeAccountMenu(); onSignOut(); }}><LogOut aria-hidden="true" size={14} />Sign out</button>}
            </div>
          </details>
        ) : null}
      </div>
    </aside>
  );
}
