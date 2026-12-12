import { BookOpen, Building2, Command, CreditCard, ExternalLink, KeyRound, Layers, Link2, ScrollText, Server, ShieldCheck, Users, X } from "lucide-react";
import { workspaceLabel } from "../lib/workspaceLabel";
import { useCallback, useEffect, useRef, type ComponentType, type KeyboardEvent, type SVGProps } from "react";
import { desktopClient, type VerifiedDesktopIdentity } from "../lib/desktopClient";
import { SideOfferCard } from "../../../components/billing/SideOfferCard";
import type { SideOffer } from "../../../lib/billing/sideOfferCard";
import { useSideOffer } from "../../../lib/billing/useSideOffer";
import type { CustomerView } from "../App";
import { CUSTOMER_NAVIGATION } from "../lib/customerNavigation";
import { DESKTOP_VERSION } from "../lib/desktopMetadata";
import { openCockpitPage } from "../lib/cockpitLinks";
import type { SettingsSection } from "../views/SettingsView";
import { playbookRoleLabel } from "../lib/releaseLabels";

export { needsYouBadges } from "../lib/needsYouBadges";

/**
 * The ☰ menu. The tab row under the top bar already lists every daily page, so the menu never
 * repeats it: it holds the workspace, admin shortcuts straight into the right Settings section,
 * cockpit-only pages (setup, admin and compliance work, per docs/product/desktop-cockpit-parity.md)
 * and help. Opening it never navigates; choosing a row acts and closes it. Escape, the backdrop
 * and ⌘\ close it too.
 */
export const MENU_ADMIN: readonly { section: SettingsSection; label: string; detail: string; Icon: ComponentType<SVGProps<SVGSVGElement>> }[] = [
  { section: "permissions", label: "Team & permissions", detail: "Members, roles and invitations", Icon: Users },
  { section: "environments", label: "Environments", detail: "Where you deploy and who approves", Icon: Server },
  { section: "checks", label: "Approval checks", detail: "What must pass before a deploy", Icon: ShieldCheck },
  { section: "access", label: "Privileged access", detail: "Time-limited elevated access and reviews", Icon: KeyRound },
  { section: "audit", label: "Audit", detail: "Who did what, signed and exportable", Icon: ScrollText },
  { section: "api-keys", label: "API keys", detail: "Keys for CI and scripts", Icon: KeyRound },
  { section: "integrations", label: "Integrations", detail: "GitHub, Slack, Teams, cloud accounts", Icon: Link2 },
  { section: "plan", label: "Usage & billing", detail: "Credits, usage and billing", Icon: CreditCard },
];

export const MENU_COCKPIT: readonly { path: string; label: string; detail: string }[] = [
  { path: "/control/governance", label: "Governance", detail: "Approval policies and approver groups" },
  { path: "/control/insights", label: "Insights", detail: "Delivery metrics and error budgets" },
  { path: "/control/services", label: "Services", detail: "Secrets, promotion and service settings" },
  { path: "/control/hosting", label: "Hosting", detail: "Apps on your own cloud servers" },
  { path: "/control/import", label: "Import pipelines", detail: "From Harness, Octopus, Actions, GitLab, Jenkins" },
  { path: "/control/trust-tools", label: "Trust tools", detail: "Seal and verify the audit log" },
];

/** Every page in the tab row; the menu must not list any of them (a test checks). */
export const TAB_ROW_LABELS: readonly string[] = ["Home", ...CUSTOMER_NAVIGATION.flatMap(group => group.items.map(item => item.label)).filter(label => label !== "Documentation")];

/** The side menu's one card (lib/billing/sideOffer.ts). Actions open the cockpit page in the browser. */
function DesktopSideOffer({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const load = useCallback(async (): Promise<SideOffer[] | null> => {
    const result = await desktopClient.sideOffers();
    return result.ok ? result.data.offers : null;
  }, []);
  const { offer, dismiss } = useSideOffer(open, load);
  if (!offer) return null;
  return <SideOfferCard offer={offer} onDismiss={dismiss} onOpen={(href) => { onNavigate(); void openCockpitPage(href).catch(() => undefined); }} />;
}

export function Sidebar({ onOpenWelcome, open = false, onClose, identity, onOpenSettings, onOpenDocs, onOpenCommands }: {
  activeView?: CustomerView; onNavigate?: (view: CustomerView) => void; onOpenWelcome?: () => void; homeVisible?: boolean;
  open?: boolean; onClose?: () => void; identity?: VerifiedDesktopIdentity;
  onOpenSettings?: (section: SettingsSection) => void; onOpenDocs?: () => void; onOpenCommands?: () => void;
  needsYou?: unknown; onOpenNeedsYou?: unknown;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    panel.current?.querySelector<HTMLElement>("nav button")?.focus();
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
  const role = identity?.role === "owner" ? "Owner" : identity?.role === "admin" ? "Administrator" : identity?.role ? playbookRoleLabel(identity.role) : undefined;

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
        {identity && <div className="studio-drawer-workspace" title={identity.organizationId}>
          <Layers aria-hidden="true" size={14} />
          <span className="truncate">{workspaceLabel(identity)}</span>
          {role && <small className="studio-drawer-role">{role}</small>}
        </div>}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {onOpenSettings && <nav aria-label="Workspace admin" className="px-3 studio-rail-nav">
            <p className="studio-rail-eyebrow text-zinc-500 px-3 mb-3">Workspace admin</p>
            <div className="studio-rail-rows">
              {MENU_ADMIN.map(item => <button key={item.section} type="button" className="sidebar-item w-full" title={item.detail} onClick={() => go(() => onOpenSettings(item.section))}>
                <span className="studio-rail-icon"><item.Icon aria-hidden className="h-4 w-4 shrink-0" /></span>
                <span>{item.label}</span>
              </button>)}
            </div>
          </nav>}
          <nav aria-label="Web cockpit" className="px-3 studio-rail-nav">
            <p className="studio-rail-eyebrow text-zinc-500 px-3 mb-3">In the web cockpit</p>
            <div className="studio-rail-rows">
              {MENU_COCKPIT.map(item => <button key={item.path} type="button" className="sidebar-item w-full" title={item.detail} aria-label={`${item.label} (opens in your browser)`} onClick={() => go(() => void openCockpitPage(item.path).catch(() => undefined))}>
                <span className="studio-rail-icon"><Building2 aria-hidden className="h-4 w-4 shrink-0" /></span>
                <span>{item.label}</span>
                <ExternalLink aria-hidden="true" size={12} className="ml-auto opacity-60" />
              </button>)}
            </div>
          </nav>
          <nav aria-label="Help" className="px-3 studio-rail-utilities studio-rail-rows">
            {onOpenDocs && <button type="button" className="sidebar-item w-full" onClick={() => go(onOpenDocs)}>
              <span className="studio-rail-icon"><BookOpen aria-hidden className="h-4 w-4 shrink-0" /></span><span>Documentation</span>
            </button>}
            {onOpenCommands && <button type="button" className="sidebar-item w-full" title="Every page, action and shortcut" onClick={() => go(onOpenCommands)}>
              <span className="studio-rail-icon"><Command aria-hidden className="h-4 w-4 shrink-0" /></span><span>Commands and shortcuts</span>
            </button>}
          </nav>
        </div>
        <DesktopSideOffer open={open} onNavigate={close} />
        <p className="studio-drawer-version">V19 {DESKTOP_VERSION}</p>
      </aside>
    </div>
  );
}
