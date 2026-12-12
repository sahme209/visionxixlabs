"use client";

import { V19Helper } from "./V19Helper";
import { V19HelperOrb } from "../../desktop/src/components/V19HelperOrb";
import { HELPER_NAME } from "@/lib/v19Helper/helperKernel";
import { cockpitHelperPage } from "@/lib/v19Helper/cockpitHelperPages";
import { installHoverTips } from "@/lib/ui/hoverTips";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { Bell, ChevronDown, CircleHelp, LogOut, Menu, Search, X } from "lucide-react";
import { COCKPIT_NAV_GROUPS as groups, COCKPIT_NAV_ITEMS, COCKPIT_TABS, cockpitPathActive } from "./cockpitNavigation";
import { CockpitCommandMenu } from "./CockpitCommandMenu";
import { CockpitSideOffer } from "./CockpitSideOffer";
import { cockpitPageLabel } from "@/lib/cockpit/pageTitle";
import { useTabIndicator } from "./useTabIndicator";
import { useLiveReviewQueue } from "./useLiveReviewQueue";
import { reviewCountsByHref, reviewQueueItems, type CockpitReviewQueue } from "@/lib/cockpit/reviewQueueItems";

/** Closes an open <details> menu on outside click or Escape, returning focus to its summary. */
function useMenu() {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => { const menu = ref.current; if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false; };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDetailsElement>) => {
    if (event.key === "Escape" && event.currentTarget.open) { event.preventDefault(); event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); }
  };
  return { ref, onKeyDown };
}

const menuPanel = "cockpit-pop-in absolute right-0 top-[calc(100%+8px)] z-40 w-[300px] max-w-[calc(100vw-24px)] rounded-xl border border-white/10 bg-[#171717] p-3 text-left shadow-2xl shadow-black/40";
const iconButton = "relative grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-md border border-white/10 text-zinc-300 hover:bg-white/5 hover:text-white [&::-webkit-details-marker]:hidden list-none";

/**
 * The cockpit frame: a top bar with what every page needs (menu, home, workspace / page, search,
 * the review bell, help, account), a tab row for everyday pages, and the full menu behind ☰.
 * Pages get the whole width; nothing that used to be in the sidebar is gone.
 */
export function CockpitShell({ children, email, workspace, roles = [], workspaceOptions = [], currentWorkspace = "", reviewQueue, backOfficeHref }: { children?: ReactNode; email: string; /** Only for owners (ADMIN_EMAILS): the private back office entrance. */ backOfficeHref?: string; workspace?: string; roles?: string[]; workspaceOptions?: { id: string; label: string; role: string }[]; currentWorkspace?: string; reviewQueue?: CockpitReviewQueue }) {
  const pathname = usePathname() ?? "";
  const [commandRequest, setCommandRequest] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [helperOpen, setHelperOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const tabRow = useRef<HTMLElement>(null);
  const indicator = useTabIndicator(tabRow, pathname);
  const workspaceMenu = useMenu(), reviewMenu = useMenu(), accountMenu = useMenu();
  const openCommands = () => setCommandRequest(value => value + 1);
  const endSession = () => void signOut({callbackUrl:"/"});
  const showWorkspaceSwitch = workspaceOptions.length > 1 || (workspaceOptions.length > 0 && !workspaceOptions.some(option => option.id === currentWorkspace));
  const active = (href: string) => cockpitPathActive(pathname, href);
  const current = COCKPIT_NAV_ITEMS.find(item => active(item.href));
  const extraTab = current && !COCKPIT_TABS.some(tab => tab.href === current.href) ? current : undefined;
  const live = useLiveReviewQueue(reviewQueue, currentWorkspace);
  const liveQueue = live.queue;
  const review = reviewQueueItems(liveQueue);
  const tabCounts = reviewCountsByHref(review);
  const reviewTotal = review.reduce((sum, item) => sum + item.count, 0);
  const reviewKnown = !!liveQueue && Object.values(liveQueue).some(value => value !== undefined);
  const reviewLabel = reviewTotal ? `Waiting for review: ${reviewTotal}` : "Nothing waiting for review";

  // One quick styled tooltip for every title and every cut-off label (lib/ui/hoverTips.ts).
  useEffect(() => installHoverTips(), []);
  // Navigating closes every menu.
  useEffect(() => {
    setMenuOpen(false);
    for (const menu of [workspaceMenu, reviewMenu, accountMenu]) if (menu.ref.current) menu.ref.current.open = false;
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!menuOpen) return;
    drawer.current?.querySelector<HTMLElement>('[aria-current="page"], a, button')?.focus();
    const button = menuButton.current;
    return () => { if (button?.isConnected) button.focus(); };
  }, [menuOpen]);
  const onDrawerKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); setMenuOpen(false); return; }
    if (event.key !== "Tab" || !drawer.current) return;
    const focusable = [...drawer.current.querySelectorAll<HTMLElement>("a, button")];
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };

  // A tab shows how many waiting items it settles, so the count leads straight to the page where they are decided.
  const tab = (href: string, label: string, Icon: (typeof COCKPIT_TABS)[number]["icon"]) => {
    const waiting = tabCounts[href] ?? 0;
    return (
      <Link key={href} href={href} aria-current={active(href) ? "page" : undefined}
        className={`relative my-1 flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2.5 text-[13px] transition hover:bg-white/5 hover:text-white ${active(href) ? "font-medium text-white" : "text-zinc-400"}`}>
        <Icon aria-hidden size={15} strokeWidth={1.6} className={active(href) ? undefined : "opacity-70"} />{label}
        {waiting > 0 && <span className="cockpit-tab-count" data-tip={`${waiting} waiting for review`} data-tone={href === "/control/changes" ? "danger" : undefined}><span aria-hidden="true">{waiting > 99 ? "99+" : waiting}</span><span className="sr-only">, {waiting} waiting for review</span></span>}
      </Link>
    );
  };

  return <div className="cockpit-shell min-h-screen bg-black text-zinc-100 selection:bg-white/20">
    <a href="#cockpit-content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3 focus:text-black">Skip to content</a>
    <header className="cockpit-topbar sticky top-0 z-30 border-b border-white/8 bg-[#111111]">
      <div className="flex h-14 items-center justify-between gap-3 px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button ref={menuButton} type="button" aria-label="Open navigation menu" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)} className={iconButton}><Menu aria-hidden size={16} /></button>
          <Link href="/control" aria-label="V19 Control overview" className="shrink-0 rounded-md p-0.5"><Image src="/brand/v19-mark.svg" width={30} height={28} alt="" className="h-7 w-[30px]" /></Link>
          <details ref={workspaceMenu.ref} onKeyDown={workspaceMenu.onKeyDown} className="relative min-w-0">
            <summary aria-label={`Workspace: ${workspace || "Workspace"}`} className="flex min-w-0 cursor-pointer list-none items-center gap-1.5 rounded-md px-1.5 py-1 text-[13px] text-zinc-300 hover:bg-white/5 hover:text-white [&::-webkit-details-marker]:hidden">
              <span className="max-w-[180px] truncate">{workspace || "Workspace"}</span><ChevronDown aria-hidden size={13} className="shrink-0 text-zinc-400" />
            </summary>
            <div className={`${menuPanel} left-0 right-auto`}>
              {showWorkspaceSwitch ? <form action="/api/account/workspace" method="post" className="space-y-2">
                <label htmlFor="active-workspace" className="text-[12px] text-zinc-400">Active workspace</label>
                <select id="active-workspace" name="organizationId" defaultValue={currentWorkspace} className="w-full min-w-0 rounded-sm border border-white/10 bg-[#151719] px-2 py-1.5 text-xs">
                  {!workspaceOptions.some(option => option.id === currentWorkspace) && <option value={currentWorkspace} disabled>Workspace access unavailable</option>}
                  {workspaceOptions.map(option => <option key={option.id} value={option.id}>{option.label} · {option.role}</option>)}
                </select>
                <button type="submit" className="cockpit-btn cockpit-btn-sm">Open workspace</button>
              </form> : <p className="truncate text-xs font-medium">{workspace || "Workspace"}</p>}
              <p className="mt-2 text-[12px] text-zinc-400">Your role: {roles.length ? roles.join(", ") : "Role unavailable"}</p>
            </div>
          </details>
          <span aria-hidden="true" className="hidden text-zinc-500 sm:inline">/</span>
          <span className="hidden truncate text-[13px] font-semibold text-white sm:inline">{current?.label ?? cockpitPageLabel(pathname)}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={openCommands} aria-keyshortcuts="Meta+K Control+K" aria-label="Search and commands" className="flex h-8 items-center gap-2 rounded-md border border-white/10 px-2 text-left text-xs text-zinc-300 hover:bg-white/5 md:w-[260px] md:px-3"><Search aria-hidden size={14} /><span className="hidden md:inline">Search and commands</span><kbd aria-hidden="true" className="ml-auto hidden rounded-sm border border-white/15 px-1.5 py-0.5 text-[12px] text-zinc-400 md:inline">⌘K</kbd></button>
          <V19HelperOrb name={HELPER_NAME} pageLabel={cockpitHelperPage(pathname).label} open={helperOpen} onToggle={() => setHelperOpen(value => !value)} />
          {reviewKnown && <details ref={reviewMenu.ref} onKeyDown={reviewMenu.onKeyDown} className="relative">
            <summary aria-label={reviewLabel} title={reviewLabel} className={iconButton}>
              <Bell aria-hidden size={15} />
              {reviewTotal > 0 && <span aria-hidden="true" className="absolute -right-1.5 -top-1.5 min-w-4 rounded-full bg-amber-300 px-1 text-center text-[12px] font-bold leading-4 text-black ring-2 ring-[#111111]">{reviewTotal > 99 ? "99+" : reviewTotal}</span>}
            </summary>
            <div className={menuPanel} role="group" aria-label="Waiting for review">
              <p className="mb-2 text-xs font-semibold text-white">Waiting for review</p>
              {review.length === 0 ? <p className="text-xs leading-5 text-zinc-400">Nothing is waiting. Production changes nobody approved, deploy approvals, agent actions and policy changes for this workspace show here.</p>
                : <ul className="grid gap-1">{review.map(item => <li key={item.key}><Link href={item.href} className="cockpit-btn gap-2.5"><span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${item.key === "unexplainedChanges" ? "bg-red-400" : "bg-amber-300"}`} /><span className="flex-1">{item.label[0].toUpperCase() + item.label.slice(1)}</span><span className="text-[12px] text-zinc-400">Review</span></Link></li>)}</ul>}
              {live.stale && live.checkedAt && <p role="status" className="mt-2 border-t border-white/8 pt-2 text-[12px] leading-5 text-zinc-400">Couldn&apos;t refresh. These counts are from {new Date(live.checkedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</p>}
            </div>
          </details>}
          <Link href="/account/help" aria-label="Help" title="Help" aria-current={active("/account/help") ? "page" : undefined} className={iconButton}><CircleHelp aria-hidden size={15} /></Link>
          <details ref={accountMenu.ref} onKeyDown={accountMenu.onKeyDown} className="relative">
            <summary aria-label={`Account menu for ${email}`} className="grid h-8 w-8 cursor-pointer list-none place-items-center rounded-full bg-white/4 text-[12px] font-medium text-zinc-200 hover:bg-white/10 [&::-webkit-details-marker]:hidden">{email.slice(0,2).toUpperCase()}</summary>
            <div className={menuPanel}>
              <p className="truncate text-xs font-medium text-white" title={email}>{email}</p>
              <p className="mt-1 text-[12px] text-zinc-400">{workspace || "Workspace"} · {roles.length ? roles.join(", ") : "Role unavailable"}</p>
              <div className="mt-3 grid gap-0.5 border-t border-white/8 pt-2 text-[13px]">
                <Link href="/control/settings" className="rounded-md px-2 py-1.5 text-zinc-200 hover:bg-white/5">Settings & sessions</Link>
                <Link href="/control/plans" className="rounded-md px-2 py-1.5 text-zinc-200 hover:bg-white/5">Review plans</Link>
                {backOfficeHref ? <a href={backOfficeHref} rel="noreferrer" title="Founder console and admin pages. Opens with your passkey." className="rounded-md px-2 py-1.5 text-zinc-200 hover:bg-white/5">Back office</a> : null}
                <button type="button" title="Ends this browser session. Paired desktop sessions can be revoked in Settings." onClick={endSession} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-zinc-200 hover:bg-white/5"><LogOut aria-hidden size={13} />Sign out</button>
              </div>
            </div>
          </details>
        </div>
      </div>
      <nav ref={tabRow} aria-label="Cockpit sections" className="relative flex h-10 items-stretch gap-0.5 overflow-x-auto px-3 [scrollbar-width:none] sm:px-5">
        {COCKPIT_TABS.map(item => tab(item.href, item.label, item.icon))}
        {extraTab && <><span aria-hidden="true" className="mx-1 my-3 w-px shrink-0 bg-white/10" />{tab(extraTab.href, extraTab.label, extraTab.icon)}</>}
        {indicator && <span aria-hidden="true" className="cockpit-tab-indicator" data-animate={indicator.animate || undefined} style={{ width: indicator.width, transform: `translateX(${indicator.left}px)` }} />}
      </nav>
    </header>
    <div className="cockpit-drawer fixed inset-0 z-50" hidden={!menuOpen} onKeyDown={onDrawerKeyDown}>
      <div aria-hidden="true" className="cockpit-fade-in absolute inset-0 bg-black/50" onClick={() => setMenuOpen(false)} />
      <div ref={drawer} role="dialog" aria-modal="true" aria-label="Navigation menu" className="cockpit-sidebar cockpit-drawer-in absolute inset-y-0 left-0 flex w-[280px] max-w-[calc(100vw-48px)] flex-col border-r border-white/8 bg-[#111111] shadow-2xl shadow-black/50">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/8 px-4">
          <Link href="/control" onClick={() => setMenuOpen(false)} className="flex items-center gap-2.5 text-sm font-semibold tracking-tight"><Image src="/brand/v19-mark.svg" width={30} height={28} alt="" className="h-7 w-[30px]" /><span>V19 <span className="ml-1 font-normal text-zinc-400">Control</span></span></Link>
          <button type="button" aria-label="Close navigation menu" onClick={() => setMenuOpen(false)} className="grid h-8 w-8 place-items-center rounded-md text-zinc-400 hover:bg-white/5 hover:text-white"><X aria-hidden size={16} /></button>
        </div>
        <nav aria-label="V19 cockpit" className="flex-1 space-y-4 overflow-y-auto px-3 py-4">
          {groups.map(group => <div key={group.label}><p className="mb-2 px-3 text-[11px] font-medium uppercase tracking-[0.12em] text-zinc-400">{group.label}</p>{group.items.map(({href,label,icon:Icon}) => <Link key={href} href={href} onClick={() => setMenuOpen(false)} aria-current={active(href) ? "page" : undefined} className={`flex min-h-[34px] items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-[13px] transition ${active(href) ? "bg-white/8 text-white" : "text-zinc-400 hover:bg-white/4 hover:text-zinc-100"}`}><Icon aria-hidden size={15} strokeWidth={1.6} />{label}</Link>)}</div>)}
        </nav>
        <CockpitSideOffer open={menuOpen} onNavigate={() => setMenuOpen(false)} />
      </div>
    </div>
    <main id="cockpit-content" className="cockpit-content w-full min-w-0 px-4 py-4 sm:px-8 [&_h1]:text-lg [&_h1]:font-medium [&_h1]:tracking-[-0.035em] [&_h1]:leading-tight [&_h2]:tracking-tight"><div key={pathname} className="cockpit-page-in">{children}</div></main>
    <CockpitCommandMenu onSignOut={endSession} openRequest={commandRequest} review={review} />
    <V19Helper open={helperOpen} onClose={() => setHelperOpen(false)} />
  </div>;
}
