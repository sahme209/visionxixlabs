import { Bookmark, BookOpen, GitBranch, House, Layers, LayoutGrid, Settings, Sparkles, X, Zap, Ticket } from "lucide-react";
import { workspaceLabel } from "../lib/workspaceLabel";
import { useEffect, useRef, type ComponentType, type KeyboardEvent, type SVGProps } from "react";
import type { VerifiedDesktopIdentity } from "../lib/desktopClient";
import type { CustomerView } from "../App";
import { CUSTOMER_NAVIGATION } from "../lib/customerNavigation";
import { DESKTOP_VERSION } from "../lib/desktopMetadata";
import type { NeedsYouCounts } from "../lib/needsYouCounts";
import type { NavigationIntent } from "../lib/navigationIntent";

/** A "needs you" count shown beside a navigation item. Hidden when unknown or zero. */
interface NeedsYouBadge { key: string; count: number; label: string; tone: "amber" | "red"; intent: NavigationIntent }

export function needsYouBadges(view: CustomerView, counts?: NeedsYouCounts): NeedsYouBadge[] {
  if (!counts) return [];
  const badges: NeedsYouBadge[] = [];
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  // Most urgent first: the tab count and the top-bar bell take the first badge's colour.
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

/**
 * The full navigation menu behind the ☰ button in the top bar (like a repository host's menu):
 * every destination grouped, with its "needs you" counts. Closed by default so pages get the
 * full width; the tab row under the top bar covers everyday switching. Opening it never
 * navigates; choosing a row navigates and closes it. Escape, the backdrop and ⌘\ close it too.
 */
export function Sidebar({ activeView, onNavigate, onOpenWelcome, homeVisible = false, open = false, onClose, identity, needsYou, onOpenNeedsYou }: { activeView: CustomerView; onNavigate: (view: CustomerView) => void; onOpenWelcome?: () => void; homeVisible?: boolean; open?: boolean; onClose?: () => void; identity?: VerifiedDesktopIdentity; needsYou?: NeedsYouCounts; onOpenNeedsYou?: (intent: NavigationIntent) => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    panel.current?.querySelector<HTMLElement>('[aria-current="page"], button')?.focus();
    return () => { if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus(); };
  }, [open]);
  const close = () => onClose?.();
  const go = (action: () => void) => { close(); action(); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key !== "Tab" || !panel.current) return;
    const focusable = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled])")];
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  const row = (item: NavItem) => {
    const isActive = !homeVisible && activeView === item.id;
    const badges = needsYouBadges(item.id, needsYou);
    const summary = badges.map(badge => badge.label).join(", ");
    return (
      <div key={item.id} className="studio-rail-item-row">
        <button title={summary ? `${item.title ?? item.label} · ${summary}` : item.title ?? item.label} type="button" aria-current={isActive ? "page" : undefined} onClick={() => go(() => onNavigate(item.id))} className="sidebar-item w-full">
          <span className="studio-rail-icon"><item.Icon aria-hidden className="h-4 w-4 shrink-0" /></span>
          <span>{item.label}</span>
        </button>
        {badges.length > 0 && <span className="studio-rail-badges">
          {badges.map(badge => <button key={badge.key} type="button" className="studio-rail-badge" data-tone={badge.tone} aria-label={`${badge.label}. Open ${item.label}`} title={badge.label}
            onClick={() => go(() => onOpenNeedsYou ? onOpenNeedsYou(badge.intent) : onNavigate(item.id))}>{badge.count > 99 ? "99+" : badge.count}</button>)}
        </span>}
      </div>
    );
  };

  return (
    <div className="studio-drawer" hidden={!open} onKeyDown={onKeyDown}>
      <div className="studio-drawer-backdrop" aria-hidden="true" onClick={close} />
      <aside ref={panel} role="dialog" aria-modal="true" aria-label="Navigation menu" className="studio-rail studio-drawer-panel flex flex-col">
        <div className="studio-rail-brand h-[54px] shrink-0 flex items-center px-[18px] border-b">
          <button type="button" aria-label="V19 home" title={`V19 v${DESKTOP_VERSION}`} onClick={() => go(() => onOpenWelcome?.())} className="flex items-center gap-2.5 rounded-md text-left focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-zinc-400">
            <img src="/brand/v19-mark.svg" alt="" className="h-[29px] w-8 shrink-0 object-contain" />
            <span className="studio-brand-name">V19</span>
          </button>
          <button type="button" onClick={close} aria-label="Close navigation menu" aria-keyshortcuts="Escape" title="Close (Esc)" className="studio-rail-toggle ml-auto"><X aria-hidden="true" size={16} /></button>
        </div>
        {identity && <p className="studio-drawer-workspace truncate" title={identity.organizationId}><Layers aria-hidden="true" size={14} />{workspaceLabel(identity)}</p>}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <nav aria-label="V19 workspace" className="px-3 studio-rail-nav">
            {CUSTOMER_NAV_GROUPS.filter(group => group.kind !== "utility").map(group => (
              <div key={group.kind}>
                <p className="studio-rail-eyebrow text-zinc-500 px-3 mb-3">{group.label}</p>
                <div className="studio-rail-rows">
                  {group.kind === "deployment" && onOpenWelcome && (
                    <button type="button" title="Home" onClick={() => go(onOpenWelcome)} aria-current={homeVisible ? "page" : undefined} className="sidebar-item w-full">
                      <House aria-hidden="true" className="h-4 w-4 shrink-0" /><span>Home</span>
                    </button>
                  )}
                  {group.items.map(row)}
                </div>
              </div>
            ))}
          </nav>
          <nav aria-label="Workspace utilities" className="px-3 studio-rail-utilities studio-rail-rows">
            {CUSTOMER_NAV_GROUPS.filter(group => group.kind === "utility").flatMap(group => group.items).map(row)}
          </nav>
        </div>
        <p className="studio-drawer-version">V19 {DESKTOP_VERSION}</p>
      </aside>
    </div>
  );
}
