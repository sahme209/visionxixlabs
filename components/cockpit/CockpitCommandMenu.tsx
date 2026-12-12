"use client";

/**
 * Keyboard-first navigation for the V19 cockpit.
 *
 * - ⌘K / Ctrl+K opens a searchable command menu (combobox + listbox).
 * - "?" opens the keyboard shortcuts sheet.
 * - "g" followed by a letter jumps to a destination (Linear/GitHub style).
 *
 * Single-character shortcuts ("?" and "g then letter") can be turned off from the shortcuts sheet
 * (WCAG 2.2 SC 2.1.4) and never fire while the person is typing.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { COCKPIT_NAV_ITEMS, type CockpitNavItem } from "./cockpitNavigation";
import { COCKPIT_SECTIONS, sectionHref } from "./cockpitSections";
import type { CockpitReviewItem } from "@/lib/cockpit/reviewQueueItems";
import type { RunListItem } from "@/lib/pipelineRuns/runGraph";

export const SINGLE_KEY_STORAGE_KEY = "v19.cockpit.singleKeyShortcuts";
export const RECENT_COMMANDS_STORAGE_KEY = "v19.cockpit.commands.recent";
const GO_WINDOW_MS = 1500;
const RECENT_LIMIT = 5;
const COMMAND_GROUPS = ["Needs you", "Recent", "Do", "Go to", "Sections", "Runs", "Account"] as const;

type CommandGroup = typeof COMMAND_GROUPS[number];
type RunTone = "ok" | "bad" | "live" | "wait" | "idle";
type Command =
  | { kind: "navigate"; group: CommandGroup; key: string; label: string; description: string; item: CockpitNavItem }
  | { kind: "open"; group: CommandGroup; key: string; label: string; description: string; href: string; keywords?: string; tone?: RunTone }
  | { kind: "action"; group: CommandGroup; key: string; label: string; description: string; run: "shortcuts" | "signout" };

/** Where each waiting item is decided, so ⌘K lands on the exact section, not just the page. */
const REVIEW_TARGET: Record<CockpitReviewItem["key"], string> = {
  unexplainedChanges: "/control/changes#review",
  securityAlerts: "/control/settings?section=security#security-alerts",
  deployApprovals: "/control/governance#deploy-approvals-heading",
  mergeApprovals: "/control/governance#deploy-approvals-heading",
  bypassApprovals: "/control/governance#deploy-approvals-heading",
  settingsChanges: "/control/governance#deploy-approvals-heading",
  accessRequests: "/control/access?tab=decide",
  changeTickets: "/control/tickets",
  batchChanges: "/control/batch",
  releasePauses: "/control/processes?tab=releases",
  agentActions: "/control/governance#pending-approvals-heading",
  gatewayRequests: "/control/agent-gateway",
  policyChanges: "/control/governance#policy-as-code-heading",
};

/** Common jobs, each opening the page where it is done. Nothing runs from the menu itself. */
const QUICK_ACTIONS: Array<{ key: string; label: string; description: string; href: string; keywords: string }> = [
  { key: "do-sample", label: "Try the sample deploy", description: "2 minutes, nothing is deployed", href: "/control/first-deploy", keywords: "demo tour start onboarding" },
  { key: "do-invite", label: "Invite a teammate", description: "Members", href: "/control/members", keywords: "add person user approver team" },
  { key: "do-connect", label: "Connect a service", description: "Integrations", href: "/control/integrations", keywords: "github slack jira servicenow aws connector" },
  { key: "do-rule", label: "Add an approval rule", description: "Governance → Environment approvals", href: "/control/governance#environment-approvals-heading", keywords: "policy production environment approvers two person" },
  { key: "do-key", label: "Create an API key", description: "API keys", href: "/control/api-keys", keywords: "token cli sdk ci" },
  { key: "do-audit", label: "Export audit evidence", description: "Audit & security", href: "/control/audit-security", keywords: "evidence soc compliance log download" },
  { key: "do-runs", label: "Watch a pipeline run live", description: "Runs", href: "/control/runs", keywords: "build ci workflow logs stage" },
];

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (target as HTMLInputElement).type;
    return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file"].includes(type);
  }
  return Boolean(target.closest('[role="combobox"], [role="textbox"]'));
}

export function readSingleKeyShortcuts(): boolean {
  try { return window.localStorage.getItem(SINGLE_KEY_STORAGE_KEY) !== "off"; } catch { return true; }
}

/** Places opened from ⌘K before, newest first. Only command keys are kept, on this browser. */
export function readRecentCommands(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(RECENT_COMMANDS_STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === "string" && key.length > 0 && key.length <= 200).slice(0, RECENT_LIMIT) : [];
  } catch { return []; }
}

function rememberCommand(key: string) {
  try { window.localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([key, ...readRecentCommands().filter(existing => existing !== key)].slice(0, RECENT_LIMIT))); } catch { /* recents stay for this page only */ }
}

function runTone(status: RunListItem["status"]): RunTone {
  if (status === "success") return "ok";
  if (status === "failed") return "bad";
  if (status === "running") return "live";
  if (status === "waiting" || status === "queued") return "wait";
  return "idle";
}

const RUN_STATUS_WORD: Record<RunTone, string> = { ok: "Succeeded", bad: "Failed", live: "Running", wait: "Waiting", idle: "Skipped or cancelled" };

function runAge(iso: string | null, now = Date.now()): string {
  const at = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(at)) return "";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/** Workflow runs as commands; each opens the exact run on the Runs page. */
export function runCommands(repository: string | null, runs: RunListItem[]): Command[] {
  if (!repository) return [];
  return runs.map(run => {
    const tone = runTone(run.status);
    return {
      kind: "open" as const, group: "Runs" as const, key: `run-${repository}-${run.id}`, tone,
      label: `${run.workflowName} #${run.runNumber}${run.branch ? ` · ${run.branch}` : ""}`,
      description: [RUN_STATUS_WORD[tone], runAge(run.createdAt)].filter(Boolean).join(" · "),
      href: `/control/runs?repository=${encodeURIComponent(repository)}&run=${run.id}`,
      keywords: `run pipeline workflow ${run.title} ${repository} ${run.event} ${RUN_STATUS_WORD[tone]}`,
    };
  });
}

export function cockpitCommands(review: CockpitReviewItem[] = [], recent: string[] = []): Command[] {
  const base = cockpitBaseCommands(review);
  const recentCommands = recent.flatMap(key => base.filter(command => command.key === key && (command.group === "Do" || command.group === "Go to")).map(command => ({ ...command, group: "Recent" as const })));
  return [...recentCommands, ...base.filter(command => !recentCommands.some(item => item.key === command.key))];
}

function cockpitBaseCommands(review: CockpitReviewItem[]): Command[] {
  return [
    ...review.map(item => ({ kind: "open" as const, group: "Needs you" as const, key: `review-${item.key}`, label: item.label, description: "Review now", href: REVIEW_TARGET[item.key], keywords: item.key === "unexplainedChanges" ? "review unapproved production change cloud console drift audit log outside v19" : item.key === "securityAlerts" ? "security alert check sensitive change owner admin" : "approve review waiting pending" })),
    ...QUICK_ACTIONS.map(action => ({ kind: "open" as const, group: "Do" as const, ...action })),
    ...COCKPIT_NAV_ITEMS.map(item => ({ kind: "navigate" as const, group: "Go to" as const, key: item.href, label: `Go to ${item.label}`, description: item.goKey ? `Shortcut: g then ${item.goKey}` : item.href, item })),
    ...COCKPIT_SECTIONS.map(section => ({ kind: "open" as const, group: "Sections" as const, key: `section-${section.id}`, label: section.label, description: `${section.pageLabel} → ${section.label}`, href: sectionHref(section), keywords: `${section.pageLabel} ${section.keywords ?? ""}` })),
    { kind: "action", group: "Account", key: "shortcuts", label: "Show keyboard shortcuts", description: "Shortcut: ?", run: "shortcuts" },
    { kind: "action", group: "Account", key: "signout", label: "Sign out of this browser", description: "Paired desktop sessions stay signed in", run: "signout" },
  ];
}

function matches(command: Command, needle: string) {
  if (!needle) return true;
  const haystack = `${command.label} ${command.description} ${command.kind === "navigate" ? command.item.keywords ?? "" : command.kind === "open" ? command.keywords ?? "" : ""} ${command.group}`.toLowerCase();
  return needle.split(/\s+/).every(word => haystack.includes(word));
}

function trapTab(event: React.KeyboardEvent, container: HTMLElement | null) {
  if (event.key !== "Tab" || !container) return;
  const focusable = Array.from(container.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"]), [href], select, textarea')).filter(el => !el.hasAttribute("disabled"));
  if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

export function CockpitCommandMenu({ onSignOut, openRequest = 0, review = [] }: { onSignOut: () => void; openRequest?: number; review?: CockpitReviewItem[] }) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [singleKey, setSingleKey] = useState(true);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const [runs, setRuns] = useState<Command[] | null | undefined>();
  const field = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const goPending = useRef<number | null>(null);

  useEffect(() => { setSingleKey(readSingleKeyShortcuts()); }, []);

  const remember = () => { if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('[aria-modal="true"]')) returnFocus.current = document.activeElement; };
  const restore = () => { const previous = returnFocus.current; returnFocus.current = null; if (previous?.isConnected) previous.focus(); };
  const openMenu = useCallback(() => { remember(); setSheetOpen(false); setQuery(""); setSelected(0); setRecent(readRecentCommands()); setMenuOpen(true); }, []);
  const closeMenu = useCallback(() => { setMenuOpen(false); restore(); }, []);
  const openSheet = useCallback(() => { if (!document.activeElement?.closest('[aria-modal="true"]')) remember(); setMenuOpen(false); setSheetOpen(true); }, []);
  const closeSheet = useCallback(() => { setSheetOpen(false); restore(); }, []);

  useEffect(() => { if (openRequest > 0) openMenu(); }, [openRequest, openMenu]);
  useEffect(() => { if (menuOpen) field.current?.focus(); }, [menuOpen]);
  // Recent workflow runs load each time the menu opens, so a run can be opened by name.
  useEffect(() => {
    if (!menuOpen) return;
    let live = true;
    setRuns(undefined);
    fetch("/api/control/pipeline-runs", { cache: "no-store" })
      .then(res => res.json())
      .then((body: { ok?: boolean; data?: { repository?: string | null; runs?: RunListItem[] } }) => {
        if (!live) return;
        setRuns(body?.ok && Array.isArray(body.data?.runs) ? runCommands(body.data?.repository ?? null, body.data!.runs!) : null);
      })
      .catch(() => { if (live) setRuns(null); });
    return () => { live = false; };
  }, [menuOpen]);
  useEffect(() => { if (sheetOpen) sheet.current?.querySelector<HTMLElement>("button, input")?.focus(); }, [sheetOpen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && key === "k") {
        event.preventDefault();
        if (menuOpen) closeMenu(); else openMenu();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || menuOpen || sheetOpen) return;
      if (isTypingTarget(event.target) || document.activeElement?.closest('[aria-modal="true"]')) return;
      if (!singleKey) return;
      if (event.key === "?") { event.preventDefault(); openSheet(); return; }
      if (goPending.current !== null && Date.now() - goPending.current <= GO_WINDOW_MS) {
        goPending.current = null;
        const target = COCKPIT_NAV_ITEMS.find(item => item.goKey === key);
        if (target) { event.preventDefault(); router.push(target.href); }
        return;
      }
      goPending.current = key === "g" && !event.shiftKey ? Date.now() : null;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, sheetOpen, singleKey, openMenu, closeMenu, openSheet, router]);

  const needle = query.trim().toLowerCase();
  const all = cockpitCommands(review, needle ? [] : recent);
  const runHits = (runs ?? []).filter(command => matches(command, needle)).slice(0, needle ? 6 : 3);
  // Page sections only appear once something is typed, so the empty menu stays short.
  const listed = all.filter(command => command.group !== "Sections" && matches(command, needle));
  const sectionHits = needle ? all.filter(command => command.group === "Sections" && matches(command, needle)).slice(0, 6) : [];
  // Group order: runs sit after destinations and before account actions.
  const results = COMMAND_GROUPS.flatMap(group => group === "Runs" ? runHits : group === "Sections" ? sectionHits : listed.filter(command => command.group === group));
  const active = results[Math.min(selected, Math.max(0, results.length - 1))];

  function choose(command: Command | undefined) {
    if (!command) return;
    if (command.kind === "navigate" || command.kind === "open") {
      setMenuOpen(false); returnFocus.current = null;
      if (command.group === "Do" || command.group === "Go to" || command.group === "Recent") rememberCommand(command.key);
      const href = command.kind === "navigate" ? command.item.href : command.href;
      // The Runs page reads its run from the address once, so a different run on the same page needs a full load.
      if (command.group === "Runs" && window.location.pathname === "/control/runs") window.location.assign(href);
      // A section on this page: change the hash so its tab opens and it scrolls into view.
      else if (command.group === "Sections" && href.split("#")[0] === window.location.pathname) window.location.hash = href.split("#")[1];
      else router.push(href);
      return;
    }
    if (command.run === "shortcuts") { setMenuOpen(false); setSheetOpen(true); return; }
    setMenuOpen(false); onSignOut();
  }

  function toggleSingleKey(next: boolean) {
    setSingleKey(next);
    try { window.localStorage.setItem(SINGLE_KEY_STORAGE_KEY, next ? "on" : "off"); } catch { /* preference stays for this page only */ }
  }

  return <>
    {menuOpen && <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh]" onMouseDown={event => { if (event.target === event.currentTarget) closeMenu(); }}>
      <div ref={menu} role="dialog" aria-modal="true" aria-label="Cockpit commands" className="w-full max-w-xl overflow-hidden rounded-xl border border-white/15 bg-[#151517] shadow-2xl" onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeMenu(); }
        else if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setSelected(index => results.length ? (Math.min(index, results.length - 1) + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length : 0); }
        else if (event.key === "Home" && event.target === field.current && !query) { event.preventDefault(); setSelected(0); }
        else if (event.key === "End" && event.target === field.current && !query) { event.preventDefault(); setSelected(Math.max(0, results.length - 1)); }
        else if (event.key === "Enter" && event.target === field.current) { event.preventDefault(); choose(active); }
        else trapTab(event, menu.current);
      }}>
        <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
          <input ref={field} role="combobox" aria-label="Search cockpit commands" aria-expanded="true" aria-controls="cockpit-command-results" aria-autocomplete="list" aria-activedescendant={active ? `cockpit-command-${active.key}` : undefined} value={query} onChange={event => { setQuery(event.target.value); setSelected(0); }} placeholder="Go to a page or run a command" className="min-w-0 flex-1 bg-transparent text-sm text-zinc-100 outline-hidden placeholder:text-zinc-400" autoComplete="off" spellCheck={false} />
          <button type="button" onClick={closeMenu} aria-label="Close commands" className="cockpit-btn cockpit-btn-sm">Esc</button>
        </div>
        {results.length ? <div id="cockpit-command-results" role="listbox" aria-label="Cockpit destinations and actions" className="max-h-80 overflow-y-auto p-2">
          {COMMAND_GROUPS.map(group => {
            const inGroup = results.filter(command => command.group === group);
            if (!inGroup.length) return null;
            return <div key={group} role="group" aria-labelledby={`cockpit-command-group-${group.replace(/\s+/g, "-")}`} className="cockpit-command-group">
              <p id={`cockpit-command-group-${group.replace(/\s+/g, "-")}`} role="presentation" className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-[0.08em] text-zinc-500">{group === "Runs" && !needle ? "Recent runs" : group}</p>
              {inGroup.map(command => <button key={command.key} id={`cockpit-command-${command.key}`} type="button" role="option" aria-selected={command === active} tabIndex={-1} onMouseMove={() => setSelected(results.indexOf(command))} onClick={() => choose(command)} className={`cockpit-command-option flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm ${command === active ? "bg-white/10 text-white" : "text-zinc-300"}`}>
                <span className="flex min-w-0 items-center gap-2.5">{group === "Needs you" && <span aria-hidden="true" className="cockpit-command-dot" />}{command.kind === "open" && command.tone && <span aria-hidden="true" className="cockpit-command-run" data-tone={command.tone} />}<span className="truncate">{command.label}</span></span>
                <span className="shrink-0 text-xs text-zinc-400">{command.description}</span>
              </button>)}
            </div>;
          })}
        </div> : <p id="cockpit-command-results" role="status" className="px-4 py-6 text-sm text-zinc-400">No matching commands.</p>}
        {runs === null && <p role="status" className="border-t border-white/10 px-4 py-2 text-[12px] text-zinc-400">Runs could not be loaded. Pages and actions still work.</p>}
        <p aria-hidden="true" className="border-t border-white/10 px-4 py-2 text-[12px] text-zinc-400">↑ ↓ move · Enter open · Esc close · ? all shortcuts</p>
      </div>
    </div>}
    {sheetOpen && <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[10vh]" onMouseDown={event => { if (event.target === event.currentTarget) closeSheet(); }}>
      <div ref={sheet} role="dialog" aria-modal="true" aria-labelledby="cockpit-shortcuts-title" className="w-full max-w-lg rounded-xl border border-white/15 bg-[#151517] p-4 shadow-2xl" onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeSheet(); }
        else trapTab(event, sheet.current);
      }}>
        <div className="flex items-center justify-between gap-3">
          <h2 id="cockpit-shortcuts-title" className="text-base font-medium text-white">Keyboard shortcuts</h2>
          <button type="button" onClick={closeSheet} className="cockpit-btn cockpit-btn-sm">Close</button>
        </div>
        <table className="mt-4 w-full text-sm">
          <caption className="sr-only">Cockpit keyboard shortcuts</caption>
          <thead><tr><th scope="col" className="pb-2 text-left text-xs font-medium text-zinc-400">Keys</th><th scope="col" className="pb-2 text-left text-xs font-medium text-zinc-400">Action</th></tr></thead>
          <tbody className="text-zinc-200">
            <tr><td className="py-1 pr-4"><kbd>⌘K</kbd> / <kbd>Ctrl+K</kbd></td><td>Open the command menu</td></tr>
            <tr className={singleKey ? undefined : "text-zinc-400"}><td className="py-1 pr-4"><kbd>?</kbd></td><td>Show this list</td></tr>
            <tr><td className="py-1 pr-4"><kbd>Tab</kbd> on load</td><td>Skip to content</td></tr>
            {COCKPIT_NAV_ITEMS.filter(item => item.goKey).map(item => <tr key={item.href} className={singleKey ? undefined : "text-zinc-400"}><td className="py-1 pr-4"><kbd>g</kbd> then <kbd>{item.goKey}</kbd></td><td>Go to {item.label}</td></tr>)}
            <tr className={singleKey ? undefined : "text-zinc-400"}><td className="py-1 pr-4"><kbd>/</kbd></td><td>Search V19 Code (on Code pages)</td></tr>
            <tr className={singleKey ? undefined : "text-zinc-400"}><td className="py-1 pr-4"><kbd>t</kbd></td><td>Go to file (in a V19 Code repository)</td></tr>
          </tbody>
        </table>
        <label className="mt-4 flex items-start gap-2 text-sm text-zinc-200">
          <input type="checkbox" checked={singleKey} onChange={event => toggleSingleKey(event.target.checked)} className="mt-1" />
          <span>Use single-key shortcuts (?, /, t and g then a letter)<span className="block text-xs text-zinc-400">Turn this off if you use speech input or a switch device. ⌘K / Ctrl+K keeps working, and “Show keyboard shortcuts” in that menu reopens this list.</span></span>
        </label>
      </div>
    </div>}
  </>;
}
