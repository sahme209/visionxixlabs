"use client";

import Link from "next/link";
import headingIndex from "@/lib/docs/guide-heading-index.json";
import { useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  BookOpenIcon,
  CloudIcon,
  CommandLineIcon,
  LockClosedIcon,
  PuzzlePieceIcon,
  QuestionMarkCircleIcon,
  RocketLaunchIcon,
  ShieldCheckIcon,
  WrenchScrewdriverIcon,
  MapIcon,
} from "@heroicons/react/24/outline";

interface DocLink {
  href: string;
  label: string;
  icon?: typeof BookOpenIcon;
  status?: "coming-soon";
}

interface DocSection {
  title: string;
  items: DocLink[];
}

/**
 * In the order a team adopts V19: start, install the app and connect, ship a governed change, set up
 * clouds and release checks, hand evidence to an auditor, add agents and extensions, then run the
 * workspace. Previous/Next follows this order.
 */
export const DOC_SECTIONS: DocSection[] = [
  {
    title: "Start here",
    items: [
      { href: "/docs", label: "Overview", icon: BookOpenIcon },
      { href: "/docs/getting-started", label: "Getting started", icon: RocketLaunchIcon },
      { href: "/docs/quickstart-checklist", label: "Quickstart checklist", icon: RocketLaunchIcon },
      { href: "/docs/surfaces", label: "Product surfaces", icon: MapIcon },
      { href: "/docs/source-modes", label: "Source modes", icon: BookOpenIcon },
      { href: "/docs/whats-new", label: "What's new, explained", icon: BookOpenIcon },
    ],
  },
  {
    title: "Desktop",
    items: [
      { href: "/docs/desktop-install", label: "Install the desktop app", icon: CommandLineIcon },
      { href: "/docs/integration-setup", label: "Integration setup", icon: PuzzlePieceIcon },
      { href: "/docs/enterprise-deployment", label: "Deploy across your company", icon: ShieldCheckIcon },
    ],
  },
  {
    title: "Ship changes",
    items: [
      { href: "/docs/approval-workflow", label: "Approval workflow", icon: LockClosedIcon },
      { href: "/docs/governance-approvals", label: "Governance approvals", icon: BookOpenIcon },
      { href: "/docs/preview-window", label: "Preview window", icon: ShieldCheckIcon },
      { href: "/docs/change-requests", label: "Change requests", icon: BookOpenIcon },
      { href: "/docs/pull-requests", label: "Pull requests and merge check", icon: ShieldCheckIcon },
      { href: "/docs/merge-rules", label: "Merge rules and merge queue", icon: ShieldCheckIcon },
      { href: "/docs/changes", label: "Changes nobody approved", icon: ShieldCheckIcon },
      { href: "/docs/flags", label: "V19 Flags", icon: ShieldCheckIcon },
      { href: "/docs/execution-plans", label: "Execution plans", icon: RocketLaunchIcon },
      { href: "/docs/rollback", label: "AWS ECS rollback", icon: WrenchScrewdriverIcon },
      { href: "/docs/break-glass", label: "Break-glass runbook", icon: WrenchScrewdriverIcon },
    ],
  },
  {
    title: "Configure delivery",
    items: [
      { href: "/docs/aws-setup", label: "AWS ECS setup", icon: CloudIcon },
      { href: "/docs/azure-setup", label: "Azure setup", icon: CloudIcon },
      { href: "/docs/gcp-setup", label: "GCP setup", icon: CloudIcon },
      { href: "/docs/hosting", label: "V19 Hosting", icon: CloudIcon },
      { href: "/docs/runners", label: "V19 Runner", icon: CommandLineIcon },
      { href: "/docs/deploy-processes", label: "Deploy processes", icon: RocketLaunchIcon },
      { href: "/docs/kubernetes", label: "Kubernetes", icon: CloudIcon },
      { href: "/docs/watch", label: "V19 Watch", icon: ShieldCheckIcon },
      { href: "/docs/on-call", label: "V19 On-call", icon: ShieldCheckIcon },
      { href: "/docs/secrets", label: "V19 Secrets", icon: LockClosedIcon },
      { href: "/docs/v19-batch", label: "V19 Batch", icon: CommandLineIcon },
    ],
  },
  {
    title: "ReleaseOps",
    items: [
      { href: "/docs/releaseops", label: "ReleaseOps overview", icon: ShieldCheckIcon },
      { href: "/docs/releaseops/connectors", label: "CI/CD connectors", icon: PuzzlePieceIcon },
      { href: "/docs/releaseops/readiness", label: "Readiness checks", icon: ShieldCheckIcon },
    ],
  },
  {
    title: "Audit & evidence",
    items: [
      { href: "/docs/audit-logs", label: "Audit evidence", icon: BookOpenIcon },
      { href: "/docs/trust-center", label: "Trust Center for reviewers", icon: ShieldCheckIcon },
      { href: "/docs/trust-tools", label: "Trust tools", icon: BookOpenIcon },
    ],
  },
  {
    title: "AI agents",
    items: [
      { href: "/docs/agent-gateway", label: "Agent gateway", icon: BookOpenIcon },
      { href: "/docs/agent-goals", label: "Agent goals and sandbox runs", icon: RocketLaunchIcon },
      { href: "/docs/offline-ai", label: "Offline AI", icon: BookOpenIcon },
      { href: "/docs/ask-v19", label: "Ask V19", icon: BookOpenIcon },
    ],
  },
  {
    title: "Extend V19",
    items: [
      { href: "/docs/v19-code", label: "V19 Code", icon: CommandLineIcon },
      { href: "/docs/plugins", label: "Apps and skills", icon: PuzzlePieceIcon },
      { href: "/docs/mcp-tools", label: "Connectors and MCP tools", icon: BookOpenIcon },
      { href: "/docs/plugin-manifest", label: "Plugin manifest", icon: BookOpenIcon },
      { href: "/docs/api-keys", label: "API keys", icon: BookOpenIcon },
      { href: "/docs/webhooks", label: "Webhooks", icon: BookOpenIcon },
      { href: "/docs/batch-providers", label: "Batch providers", icon: BookOpenIcon },
    ],
  },
  {
    title: "Workspace",
    items: [
      { href: "/docs/workspaces", label: "Workspaces", icon: BookOpenIcon },
      { href: "/docs/members", label: "Members and roles", icon: BookOpenIcon },
      { href: "/docs/sso-setup", label: "Set up company sign-in", icon: LockClosedIcon },
      { href: "/docs/usage-billing", label: "Usage and billing", icon: BookOpenIcon },
      { href: "/docs/settings", label: "Settings and sessions", icon: BookOpenIcon },
    ],
  },
  {
    title: "Trust & security",
    items: [
      { href: "/docs/security-model", label: "Security model", icon: ShieldCheckIcon },
      { href: "/docs/permissions-model", label: "Permissions model", icon: LockClosedIcon },
      { href: "/docs/oauth-setup", label: "OAuth setup", icon: LockClosedIcon },
    ],
  },
  {
    title: "Reference",
    items: [
      { href: "/docs/troubleshooting", label: "Troubleshooting", icon: WrenchScrewdriverIcon },
      { href: "/docs/status-notifications", label: "Status page notifications", icon: BookOpenIcon },
      { href: "/docs/faq", label: "FAQ", icon: QuestionMarkCircleIcon },
      { href: "/docs/glossary", label: "Glossary", icon: BookOpenIcon },
    ],
  },
];

export function DocsSidebar({ onNavigate }: { onNavigate?: (href: string) => void } = {}) {
  const pathname = usePathname();
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const prefix = useId();
  const terms = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const sections = DOC_SECTIONS.map(section => ({
    ...section,
    items: section.items.filter(item => {
      const headings = headingIndex.guides.find(guide => guide.href === item.href)?.fields ?? [];
      const text = [section.title, item.label, ...headings].join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    }),
  })).filter(section => section.items.length > 0);
  const resultCount = sections.reduce((count, section) => count + section.items.length, 0);

  return (
    <nav aria-label="Documentation navigation" className="space-y-6">
      <div className="space-y-2 px-3">
        <label htmlFor={`${prefix}-query`} className="block text-sm font-medium text-zinc-200">Find a guide</label>
        <p id={`${prefix}-scope`} className="text-xs leading-5 text-zinc-400">Filters guide titles, section names, summaries and headings. It does not search full article text or provide answers.</p>
        <input ref={field} id={`${prefix}-query`} type="search" value={query}
          aria-describedby={`${prefix}-scope`} aria-controls={`${prefix}-results`}
          onChange={event => setQuery(event.target.value)} placeholder="Task, heading or guide title"
          className="min-h-11 w-full rounded-lg border border-white/15 bg-white/3 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-400 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/40" />
        {query && <button type="button" onClick={() => { setQuery(""); field.current?.focus(); }} className="min-h-11 rounded-lg px-2 text-xs text-zinc-300 underline underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white/40">Clear guide filter</button>}
        <p role="status" aria-live="polite" aria-atomic="true" className="text-xs leading-5 text-zinc-400">{resultCount ? `${resultCount} ${resultCount === 1 ? "guide" : "guides"} shown` : "No guides match."}</p>
      </div>
      <div id={`${prefix}-results`} className="space-y-6">
      {sections.map((section) => (
        <div key={section.title}>
          <p className="px-3 mb-1.5 text-[10px] font-semibold text-zinc-400 uppercase tracking-widest">
            {section.title}
          </p>
          <ul className="space-y-0.5">
            {section.items.map((item) => {
              const Icon = item.icon ?? BookOpenIcon;
              const isActive = pathname === item.href;
              const isComing = item.status === "coming-soon";
              return (
                <li key={item.href}>
                  {isComing ? (
                    <span
                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-sm text-zinc-600 cursor-not-allowed"
                      aria-disabled="true"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      <span className="text-[9px] font-semibold uppercase tracking-wider text-zinc-700 bg-white/2 border border-white/4 rounded-full px-1.5 py-px">
                        soon
                      </span>
                    </span>
                  ) : (
                    <Link
                      href={item.href} prefetch={false}
                      onNavigate={() => onNavigate?.(item.href)}
                      aria-current={isActive ? "page" : undefined}
                      className={`flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-sm transition-colors ${
                        isActive
                          ? "bg-white/8 text-white border border-white/15"
                          : "text-zinc-400 hover:text-white hover:bg-white/4 border border-transparent"
                      }`}
                    >
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-zinc-300" : ""}`} />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      </div>
    </nav>
  );
}

/** Look up the next/previous doc page based on the current pathname. */
export function getDocAdjacent(pathname: string): { prev?: DocLink; next?: DocLink } {
  const flat: DocLink[] = DOC_SECTIONS.flatMap((s) => s.items).filter((l) => l.status !== "coming-soon");
  const idx = flat.findIndex((l) => l.href === pathname);
  if (idx === -1) return {};
  return {
    prev: idx > 0 ? flat[idx - 1] : undefined,
    next: idx < flat.length - 1 ? flat[idx + 1] : undefined,
  };
}
