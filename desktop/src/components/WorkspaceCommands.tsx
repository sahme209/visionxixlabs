import {useEffect, useRef, useState} from "react";
import type {CustomerView} from "../App";
import {desktopClient} from "../lib/desktopClient";
import {releaseRequestTone, runResultTone, StatusIconChip} from "./StatusBadge";
import {matchesWords, readRecentCommands, rememberCommand} from "../lib/commandSearch";
import {DESKTOP_VIEW_SHORTCUTS, shortcutLabel} from "../lib/customerNavigation";
import {setNavigationIntent, type NavigationIntent} from "../lib/navigationIntent";
import type {NeedsYouCounts} from "../lib/needsYouCounts";
import {needsYouBadges} from "../lib/needsYouBadges";
import {SETTINGS_SEARCH, type SettingsSection} from "../views/SettingsView";
import {COCKPIT_ONLY_PAGES, COCKPIT_SETUP_PAGES} from "../lib/cockpitParity";
import {openCockpitPage} from "../lib/cockpitLinks";

type ReleaseHit = {id: string; version: number; title: string; status: string; environment: string | null};
type RunHit = {id: string; repository: string; ref: string | null; status: string; conclusion: string | null; createdAt: string};
type ResultGroup = "Needs you" | "Recent" | "Go to" | "Do" | "Settings" | "Web cockpit" | "Releases" | "Runs";

/** Extra words people type for cockpit pages, so ⌘K finds admin features that live only there. */
const COCKPIT_KEYWORDS: Record<string, string> = {
  "/control/insights": "reports metrics dora four keys lead time",
  "/control/audit-security": "auditor room regulator audit evidence pack sox soc2 change report",
  "/control/runners": "runner runners tests own server github actions ci flaky slow slower steps deploys windows rolling",
  "/control/processes": "deploy process release releases lifecycle phases paused pause manual intervention step templates octopus",
  "/control/watch": "production guard metric checks kubernetes live truth status page rollback",
  "/control/governance": "deploy calendar slot rule agent hand-offs approver groups preview window",
  "/control/on-call": "schedule rotation escalation noise coverage gaps",
  "/control/hosting": "servers server v19-run managed docker domains tls apps host",
  "/control/code": "v19 code forge pull requests repositories review merge",
  "/control/webhooks": "webhook events endpoint slack discord google chat",
  "/control/trust-tools": "seal verify audit log replay rule preview",
  "/control/services": "secrets promotion service settings",
  "/control/import": "migrate harness octopus github actions gitlab jenkins pipelines",
  "/control/changes": "cloud change watch setup",
  "/control/usage-billing": "buy credits invoices payment card",
  "/control/settings": "browser sessions two-step mfa security alerts",
};

/** Things to do, not just places to go. Each opens the exact screen where the work starts. */
const ACTIONS: Array<{key: string; label: string; keywords: string; description: string; intent: NavigationIntent}> = [
  {key: "action-deploy", label: "Start a deploy", keywords: "deploy ship release environment readiness rollout now", description: "Deployments → Deploy: pick an environment and check readiness", intent: {view: "deployment-requests", filter: "deploy"}},
  {key: "action-rollback", label: "Roll back a deployment", keywords: "rollback roll back revert undo last good version redeploy previous", description: "Deployments → Deploy: pick the environment, then roll back to its last good version", intent: {view: "deployment-requests", filter: "deploy"}},
  {key: "action-change-request", label: "Plan a change request", keywords: "change request plan release window rollback cab owners", description: "Tickets → Change requests: window, owners, validation and rollback plan", intent: {view: "deployment-requests", filter: "releases"}},
  {key: "action-approvals", label: "Review approvals waiting on me", keywords: "approve approval waiting review decide sign off", description: "Deployments → Deploy → Approvals", intent: {view: "deployment-requests", filter: "approvals_waiting"}},
  {key: "action-failed-runs", label: "Open the latest failed run", keywords: "failed failure broken red run error investigate", description: "Deployments → Runs → Run history, opened on the newest failure", intent: {view: "deployment-requests", filter: "failed_runs"}},
];

/** "3 min ago" style age for run rows; empty when the time cannot be read. */
export function commandAge(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function runStatusLabel(status: string, conclusion: string | null): string {
  if (conclusion) return conclusion.replace(/_/g, " ");
  return status.replace(/_/g, " ");
}
const COMMANDS: Array<{view: CustomerView; label: string; keywords: string; key?: string; description?: string; intent?: NavigationIntent}> = [
  {view: "agent", label: "Open Agent", keywords: "chat conversation assistant"},
  {view: "repository-workspace", label: "Open Repositories", keywords: "github repository git files editor changes diff worktree"},
  {view: "deployment-requests", label: "Open Deployments", keywords: "release workspace deploy approvals recovery"},
  {view: "deployment-requests", key: "deployments-runs", label: "Deployments: Runs", keywords: "running runs workflow history follow", description: "Running and recent deployments", intent: {view: "deployment-requests", filter: "runs"}},
  {view: "deployment-requests", key: "deployments-scheduled", label: "Deployments: Calendar", keywords: "calendar change calendar freeze window book scheduled approved change window deploy in window", description: "Approved change requests waiting for their window", intent: {view: "deployment-requests", filter: "scheduled"}},
  {view: "deployment-requests", key: "tickets-change-requests", label: "Tickets: Change requests", keywords: "change request planned release change window rollback plan", description: "Plan a change with a window, scope, validation and rollback", intent: {view: "deployment-requests", filter: "releases"}},
  {view: "tickets", label: "Open Tickets", keywords: "incident case change tickets"},
  {view: "changes", label: "Open Changes", keywords: "production changes cloud console drift outside unexplained review mark reviewed governed config flags firewall database"},
  {view: "airflow-automation", label: "Open Batches", keywords: "airflow automation batch dags workflows"},
  {view: "plugins-skills", label: "Open Apps & Skills", keywords: "apps plugins skills connectors integrations outlook capabilities customization MCP"},
  {view: "docs", label: "Open documentation", keywords: "help guidance"},
  {view: "axiom-bot", label: "Open Runbooks", keywords: "runbook saved task v19 bot axiom bot draft automation"},
  {view: "settings", label: "Open settings", keywords: "preferences appearance account billing models permissions"},
];
const DESCRIPTIONS:Record<CustomerView,string>={
 agent:"Research, code and review", "axiom-bot":"Runbooks and reviewed app actions",
 "repository-workspace":"Files, diffs and repository sync", "deployment-requests":"Scope, approvals and delivery evidence",
 tickets:"Recorded deployment incidents and change tickets", changes:"Production changes nobody approved, and governed non-code changes", "airflow-automation":"Airflow runs and batch operations", "plugins-skills":"Connections and reusable skills",
 docs:"Guides and operating references", settings:"Account, models and preferences",
};
export function WorkspaceCommands({open, onOpenChange, onNavigate, onOpenRelease, onOpenSettings, needsYou}: {open: boolean; onOpenChange: (open: boolean) => void; onNavigate: (view: CustomerView) => void; onOpenRelease?: (release: {id: string; version: number}) => void; /** Opens one Settings section; without it, Settings sections are not listed. */ onOpenSettings?: (section: SettingsSection) => void; needsYou?: NeedsYouCounts}) {
  const [query, setQuery] = useState(""), [selected, setSelected] = useState(0);
  const [releases, setReleases] = useState<ReleaseHit[] | null | undefined>();
  const [runs, setRuns] = useState<RunHit[] | null | undefined>();
  const [recent, setRecent] = useState<string[]>([]);
  const field = useRef<HTMLInputElement>(null), dialog = useRef<HTMLDivElement>(null);
  const needle = query.trim().toLowerCase();
  const destinations = COMMANDS.filter(command => matchesWords(`${command.label} ${command.keywords} ${command.description ?? DESCRIPTIONS[command.view]}`, needle));
  const actionHits = ACTIONS.filter(action => matchesWords(`${action.label} ${action.keywords} ${action.description}`, needle));
  // An action whose own name is what was typed ("rollback" → Roll back a deployment) comes before places to go.
  const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const namedAction = (action: typeof ACTIONS[number]) => Boolean(needle) && squash(action.label).includes(squash(needle));
  const leadingActions = actionHits.filter(namedAction), laterActions = actionHits.filter(action => !namedAction(action));
  // Settings sections only when typing, so the empty menu stays short.
  const settingsHits = onOpenSettings && needle ? SETTINGS_SEARCH.filter(entry => matchesWords(`${entry.label} ${entry.group} settings ${entry.keywords}`, needle)).slice(0, 5) : [];
  const releaseHits = onOpenRelease && releases ? releases.filter(release => matchesWords(`${release.title} ${release.environment ?? ""} ${release.status} v${release.version} release`, needle)).slice(0, needle ? 6 : 3) : [];
  const runHits = runs ? runs.filter(run => matchesWords(`${run.repository} ${run.ref ?? ""} ${runStatusLabel(run.status, run.conclusion)} run deploy`, needle)).slice(0, needle ? 6 : 3) : [];
  // Cockpit-only pages and the admin half of shared pages, only when typing; they open in the browser.
  const cockpitHits = needle ? [...COCKPIT_ONLY_PAGES, ...COCKPIT_SETUP_PAGES].filter(page => matchesWords(`${page.title} ${page.detail} cockpit web ${COCKPIT_KEYWORDS[page.path] ?? ""}`, needle)).slice(0, 4) : [];
  // With nothing typed, places opened from this menu before come first (destinations only, never data).
  const recentKeys = needle ? [] : recent.filter(key => destinations.some(command => (command.key ?? command.view) === key));
  const recentDestinations = recentKeys.map(key => destinations.find(command => (command.key ?? command.view) === key)!);
  const otherDestinations = destinations.filter(command => !recentKeys.includes(command.key ?? command.view));
  // What is waiting on this person comes first, and opens the exact filtered list behind it.
  const waiting = (["deployment-requests", "tickets", "changes", "airflow-automation", "settings"] as const).flatMap(view => needsYouBadges(view, needsYou))
    .filter(badge => !needle || `${badge.label} needs you review waiting`.toLowerCase().includes(needle));
  type Result = {key: string; group: ResultGroup; label: string; description: string; settings?: SettingsSection; cockpitPath?: string; release?: ReleaseHit; run?: RunHit; view?: CustomerView; intent?: NavigationIntent; shortcut?: string; ariaShortcut?: string; tone?: "amber" | "red"; remember?: boolean};
  const destinationResult = (command: typeof COMMANDS[number], group: ResultGroup): Result => {
    const key = command.intent ? undefined : (DESKTOP_VIEW_SHORTCUTS as Record<string, string>)[command.view];
    return {key: command.key ?? command.view, group, label: command.label, description: command.description ?? DESCRIPTIONS[command.view], view: command.view, intent: command.intent, shortcut: key ? shortcutLabel(key) : undefined, ariaShortcut: key ? `Meta+${key} Control+${key}` : undefined, remember: true};
  };
  const results: Result[] = [
    ...waiting.map(badge => ({key: `needs-${badge.key}`, group: "Needs you" as const, label: badge.label.charAt(0).toUpperCase() + badge.label.slice(1), description: "Needs you · open the list", view: badge.intent.view, intent: badge.intent, tone: badge.tone})),
    ...leadingActions.map(action => ({key: action.key, group: "Do" as const, label: action.label, description: action.description, view: action.intent.view, intent: action.intent, remember: true})),
    ...recentDestinations.map(command => destinationResult(command, "Recent")),
    ...otherDestinations.map(command => destinationResult(command, "Go to")),
    ...laterActions.map(action => ({key: action.key, group: "Do" as const, label: action.label, description: action.description, view: action.intent.view, intent: action.intent, remember: true})),
    ...settingsHits.map(entry => ({key: `settings-${entry.section}`, group: "Settings" as const, label: `Settings: ${entry.label}`, description: `Settings → ${entry.group} → ${entry.label}`, settings: entry.section, remember: true})),
    ...cockpitHits.map(page => ({key: `cockpit-${page.path}`, group: "Web cockpit" as const, label: `${page.title} in the web cockpit`, description: `${page.detail} Opens in your browser.`, cockpitPath: page.path})),
    ...releaseHits.map(release => ({key: `release-${release.id}-${release.version}`, group: "Releases" as const, label: `Open release ${release.title}`, description: `Version ${release.version}${release.environment ? ` · ${release.environment}` : ""} · ${release.status}`, release})),
    ...runHits.map(run => ({key: `run-${run.id}`, group: "Runs" as const, label: `Open run ${run.repository}${run.ref ? ` · ${run.ref}` : ""}`, description: [runStatusLabel(run.status, run.conclusion), commandAge(run.createdAt)].filter(Boolean).join(" · "), run, view: "deployment-requests" as const, intent: {view: "deployment-requests" as const, filter: "run" as const, runId: run.id}})),
  ];
  useEffect(() => {
    if (!open || !onOpenRelease) return;
    let live = true;
    setReleases(undefined);
    Promise.resolve().then(() => desktopClient.deploymentRequests()).then(result => {
      if (!live) return;
      setReleases(result.ok ? result.data.map(row => ({id: row.id, version: row.version, title: row.title, status: row.status, environment: row.releaseContext.scope.targetEnvironment})) : null);
    }).catch(() => { if (live) setReleases(null); });
    return () => { live = false; };
  }, [open, onOpenRelease]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setRuns(undefined);
    Promise.resolve().then(() => desktopClient.listDeploymentExecutions()).then(result => {
      if (!live) return;
      setRuns(result.ok ? [...result.data.executions].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map(row => ({id: row.id, repository: row.repositoryFullName, ref: row.sourceRef, status: row.status, conclusion: row.conclusion, createdAt: row.createdAt})) : null);
    }).catch(() => { if (live) setRuns(null); });
    return () => { live = false; };
  }, [open]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const commandShortcut = (!event.shiftKey && key === "k") || (event.shiftKey && key === "p");
      if ((event.metaKey || event.ctrlKey) && commandShortcut && !event.altKey && !event.isComposing && event.keyCode !== 229) {
        if (!open && document.activeElement?.closest('[aria-modal="true"]')) return;
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", shortcut); return () => window.removeEventListener("keydown", shortcut);
  }, [open, onOpenChange]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    setQuery(""); setSelected(0); setRecent(readRecentCommands()); field.current?.focus();
    return () => {if (previous?.isConnected) previous.focus();};
  }, [open]);
  function choose(index: number) {const item = results[index]; if (!item) return; if (item.remember) rememberCommand(item.key); if (item.settings) onOpenSettings?.(item.settings); else if (item.cockpitPath) void openCockpitPage(item.cockpitPath).catch(() => undefined); else if (item.release) onOpenRelease?.({id: item.release.id, version: item.release.version}); else if (item.view) { if (item.intent) setNavigationIntent(item.intent); onNavigate(item.view); } onOpenChange(false);}
  if (!open) return null;
  return <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-6 pt-[12vh]" onMouseDown={event => {if (event.target === event.currentTarget) onOpenChange(false);}}>
    <div ref={dialog} role="dialog" aria-modal="true" aria-label="Desktop commands" className="w-full max-w-xl overflow-hidden rounded-xl border border-white/15 bg-[#1a1b1e] shadow-2xl" onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (event.key === "Escape") {event.preventDefault(); event.stopPropagation(); onOpenChange(false);}
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") {event.preventDefault(); setSelected(index => results.length ? (index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length : 0);}
      else if (event.key === "Enter" && event.target === field.current) {event.preventDefault(); choose(selected);}
      else if (event.key === "Tab") {
        const focusable = dialog.current?.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"])');
        const first = focusable?.[0], last = focusable?.[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {event.preventDefault(); last?.focus();}
        else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first?.focus();}
      }
    }}>
      <div className="flex items-center gap-3 border-b border-white/8 px-4 py-3"><input ref={field} role="combobox" aria-label="Search desktop commands" aria-expanded="true" aria-controls="desktop-command-results" aria-autocomplete="list" aria-activedescendant={results[selected] ? `desktop-command-${results[selected].key}` : undefined} value={query} onChange={event => {setQuery(event.target.value); setSelected(0);}} placeholder="Where would you like to go?" className="min-w-0 flex-1 bg-transparent text-sm text-zinc-100 outline-hidden placeholder:text-zinc-500"/><button type="button" onClick={() => onOpenChange(false)} aria-label="Close commands" className="rounded-sm border border-white/10 px-1.5 py-0.5 text-[12px] text-zinc-500">Esc</button></div>
      <div id="desktop-command-results" role="listbox" aria-label="Desktop destinations" className="max-h-80 overflow-y-auto p-2">{results.map((command, index) => <div key={command.key}>{(index === 0 || results[index - 1].group !== command.group) && (index > 0 || command.group !== "Go to") && <p className={`px-3 pb-1 ${index === 0 ? "pt-2" : "pt-3"} text-[11px] font-medium uppercase tracking-wider text-zinc-500`} aria-hidden="true">{!needle && command.group === "Releases" ? "Recent releases" : !needle && command.group === "Runs" ? "Recent runs" : command.group}</p>}<button type="button" role="option" aria-label={command.label} aria-describedby={`desktop-command-description-${command.key}`} aria-selected={index === selected} aria-keyshortcuts={command.ariaShortcut} id={`desktop-command-${command.key}`} tabIndex={-1} onMouseMove={() => setSelected(index)} onClick={() => choose(index)} className={`flex w-full items-start gap-2.5 rounded-md px-3 py-2.5 text-left text-xs transition-colors ${index === selected ? "bg-white/10 text-white" : "text-zinc-400"}`}>{command.tone && <span className="mt-0.5"><StatusIconChip tone={command.tone} shape={command.tone === "red" ? "failure" : "waiting"} size={12}/></span>}{command.release && (() => { const t = releaseRequestTone(command.release.status); return <span className="mt-0.5"><StatusIconChip tone={t.tone} shape={t.shape} size={12}/></span>; })()}{command.run && (() => { const t = runResultTone(command.run.status, command.run.conclusion); return <span className="mt-0.5"><StatusIconChip tone={t.tone} shape={t.shape} size={12}/></span>; })()}<span className="min-w-0"><span className="block truncate text-sm">{command.release ? command.release.title : command.run ? `${command.run.repository}${command.run.ref ? ` · ${command.run.ref}` : ""}` : command.label}</span><span id={`desktop-command-description-${command.key}`} className="mt-1 block text-xs text-zinc-500">{command.description}</span></span>{command.shortcut && <kbd aria-hidden="true" className="ml-auto shrink-0 self-center rounded-sm border border-white/10 px-1.5 py-0.5 text-[11px] text-zinc-500">{command.shortcut}</kbd>}</button></div>)}{results.length === 0 && <p role="status" className="px-3 py-4 text-xs text-zinc-500">No matching commands.</p>}{onOpenRelease && releases === undefined && <p role="status" className="craft-loading px-3 py-2">Loading releases…</p>}{onOpenRelease && releases === null && <p role="status" className="px-3 py-2 text-[11px] text-zinc-500">Releases could not be loaded. Destinations still work.</p>}{runs === null && <p role="status" className="px-3 py-2 text-[11px] text-zinc-500">Runs could not be loaded. Destinations still work.</p>}</div>
      <p className="border-t border-white/6 px-4 py-2 text-[12px] text-zinc-500">↑ ↓ navigate · Enter open · Esc close · {shortcutLabel("1")}–{shortcutLabel("8")} jump to a view</p>
    </div>
  </div>;
}
