"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { Home, ShieldCheck, Bot, Plug, CreditCard, Users, Settings, ScrollText, BookOpen, LayoutGrid, Workflow, LogOut, LineChart, SlidersHorizontal, ListChecks, Boxes, Webhook, Import, Activity, Building2, GitCompareArrows, Ticket, Server } from "lucide-react";

const groups = [
  { label: "Workspace", items: [
    { href: "/control", label: "Overview", icon: Home },
    { href: "/control/governance", label: "Governance", icon: ShieldCheck },
    { href: "/control/runs", label: "Runs", icon: Activity },
    { href: "/control/tickets", label: "Tickets", icon: Ticket },
    { href: "/control/changes", label: "Changes", icon: GitCompareArrows },
    { href: "/control/insights", label: "Insights", icon: LineChart },
    { href: "/control/services", label: "Services", icon: Boxes },
    { href: "/control/import", label: "Import", icon: Import },
    { href: "/control/variables", label: "Variables", icon: SlidersHorizontal },
    { href: "/control/hosting", label: "Hosting", icon: Server },
    { href: "/control/checks", label: "Checks", icon: ListChecks },
    { href: "/control/runbooks", label: "Runbooks", icon: BookOpen },
    { href: "/control/tenants", label: "Tenants", icon: Building2 },
    { href: "/control/ai-agents", label: "AI & Agents", icon: Bot },
    { href: "/control/agent-gateway", label: "Agent gateway", icon: Bot },
    { href: "/control/trust-tools", label: "Trust tools", icon: ShieldCheck },
    { href: "/control/airflow", label: "Batches", icon: Workflow },
    { href: "/control/integrations", label: "Integrations", icon: Plug },
    { href: "/control/plugins", label: "Apps & Skills", icon: LayoutGrid },
  ] },
  { label: "Organization", items: [
    { href: "/control/members", label: "Members", icon: Users },
    { href: "/control/usage-billing", label: "Usage & billing", icon: CreditCard },
    { href: "/control/audit-security", label: "Audit & Security", icon: ScrollText },
  ] },
  { label: "Account", items: [
    { href: "/control/api-keys", label: "API keys", icon: Settings },
    { href: "/control/webhooks", label: "Webhooks", icon: Webhook },
    { href: "/control/settings", label: "Settings & sessions", icon: Settings },
    { href: "/account/help", label: "Help", icon: BookOpen },
  ] },
];

export function CockpitShell({ children, email, workspace, roles = [], workspaceOptions = [], currentWorkspace = "" }: { children?: ReactNode; email: string; workspace?: string; roles?: string[]; workspaceOptions?: { id: string; label: string; role: string }[]; currentWorkspace?: string }) {
  const pathname = usePathname();
  const showWorkspaceSwitch = workspaceOptions.length > 1 || (workspaceOptions.length > 0 && !workspaceOptions.some(option => option.id === currentWorkspace));
  const active = (href: string) => href === "/control" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  return <div className="min-h-screen bg-black text-zinc-100 selection:bg-orange-400/25">
    <a href="#cockpit-content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3 focus:text-black">Skip to content</a>
    <aside className="cockpit-sidebar border-b border-white/8 bg-[#111111] lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-[264px] lg:flex-col lg:border-b-0 lg:border-r">
      <Link href="/control" className="flex h-[72px] items-center gap-2.5 px-5 text-sm font-semibold tracking-tight"><Image src="/vision-xix-logo.png" width={28} height={28} alt="" className="h-7 w-7" /><span>V19 <span className="ml-1 text-zinc-400 font-normal">Control</span></span></Link>
      <div className={`mx-3 rounded-lg border border-white/8 bg-white/2.5 px-3 py-2.5 ${showWorkspaceSwitch ? "block" : "hidden lg:block"}`}>{showWorkspaceSwitch ? <form action="/api/account/workspace" method="post" className="space-y-2">
        <label htmlFor="active-workspace" className="sr-only">Active workspace</label>
        <select id="active-workspace" name="organizationId" defaultValue={currentWorkspace} className="w-full min-w-0 rounded-sm border border-white/10 bg-[#151719] px-2 py-1.5 text-xs">
          {!workspaceOptions.some(option => option.id === currentWorkspace) && <option value={currentWorkspace} disabled>Workspace access unavailable</option>}
          {workspaceOptions.map(option => <option key={option.id} value={option.id}>{option.label} · {option.role}</option>)}
        </select>
        <button type="submit" className="rounded-sm border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/5">Open workspace</button>
      </form> : <p className="truncate text-xs font-medium">{workspace || "Workspace"}</p>}<p className="mt-1 text-[11px] text-zinc-400">{roles.length ? roles.join(", ") : "Role unavailable"}</p></div>
      <nav aria-label="V19 cockpit" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:mt-4 lg:block lg:flex-1 lg:space-y-4 lg:overflow-y-auto">
        {groups.map(group => <div key={group.label} className="flex shrink-0 gap-1 lg:block"><p className="mb-2 hidden px-3 text-[10px] font-medium uppercase tracking-[0.12em] text-zinc-400 lg:block">{group.label}</p>{group.items.map(({href,label,icon:Icon}) => <Link key={href} href={href} aria-current={active(href) ? "page" : undefined} className={`flex min-h-[34px] items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-[13px] transition focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-orange-400 ${active(href) ? "bg-white/8 text-white" : "text-zinc-400 hover:bg-white/4 hover:text-zinc-100"}`}><Icon aria-hidden size={15} strokeWidth={1.6} />{label}</Link>)}</div>)}
      </nav>
      <div className="hidden space-y-3 border-t border-white/8 p-4 lg:block"><Link href="/control/plans" className="flex min-h-9 items-center justify-center rounded-md border border-white/10 text-xs text-zinc-200 hover:bg-white/5">Review plans</Link><div className="flex items-center gap-2"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-orange-400/10 text-[10px] text-orange-200">{email.slice(0,2).toUpperCase()}</span><span className="truncate text-[11px] text-zinc-400" title={email}>{email}</span><button aria-label="Sign out" title="Ends this browser session. Paired desktop sessions can be revoked in Settings." onClick={() => void signOut({callbackUrl:"/"})} className="ml-auto rounded-sm p-2 text-zinc-400 hover:bg-white/5 hover:text-white"><LogOut size={14} /></button></div></div>
    </aside>
    <div className="lg:pl-[264px]">
      <header className="flex h-12 items-center lg:hidden justify-between border-b border-white/6 px-5 text-xs text-zinc-400 sm:px-8"><span>Workspace <span aria-hidden="true" className="mx-2 text-zinc-600">/</span><span className="text-zinc-300">{groups.flatMap(g=>g.items).find(i=>active(i.href))?.label ?? "V19 Control"}</span></span><button onClick={() => void signOut({callbackUrl:"/"})} title="Ends this browser session; paired devices remain signed in." className="rounded-sm px-2 py-1.5 text-zinc-400 hover:bg-white/5">Sign out</button></header>
      <main id="cockpit-content" className="cockpit-content w-full min-w-0 px-5 py-8 sm:px-8 lg:px-8 lg:py-8 [&_h1]:text-2xl [&_h1]:font-medium [&_h1]:tracking-[-0.035em] [&_h1]:leading-tight [&_h2]:tracking-tight">{children}</main>
    </div>
  </div>;
}
