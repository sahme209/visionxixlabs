import { CraftEmpty } from "../components/CraftEmpty";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { SkeletonRows } from "../components/SkeletonRows";
import { ArrowLeft, ArrowRight, ChevronDown, CircleCheck, Clock, Columns3, GitBranch, LayoutGrid, List, RefreshCw, Search, ShieldCheck, TriangleAlert } from "lucide-react";
import { z } from "zod";
import { DesktopDialog } from "../components/DesktopDialog";
import { CloneRepositoryPanel } from "../components/CloneRepositoryPanel";
import { PullRequestsPanel } from "../components/pulls/PullRequestsPanel";
import { InV19Panel } from "../components/InV19Panel";
import { desktopClient } from "../lib/desktopClient";
import { useSearchShortcut } from "../lib/useSearchShortcut";
import { subscribeNavigationIntent, takeNavigationIntent } from "../lib/navigationIntent";
import "./RepositoryDirectoryView.css";
import { runStateLabel } from "../lib/releaseLabels";

const providers = {github: "GitHub", gitlab: "GitLab", azuredevops: "Azure DevOps", other: "Other"};
/** Where a fact came from. Servers before live reads don't send it; treat that as recorded. */
const signalState = z.union([
  z.object({status: z.enum(["live", "recorded"])}),
  z.object({status: z.literal("unavailable"), reason: z.string().min(1), fix: z.string().min(1)}),
]).catch({status: "recorded"});
const recordedSignals = {workflow: {status: "recorded"}, pullRequests: {status: "recorded"}, protection: {status: "recorded"}} as const;
const repositoryList = z.object({
  repositories: z.array(z.object({
    id: z.string().min(1),
    displayName: z.string().min(1),
    provider: z.enum(["github", "gitlab", "azuredevops", "other"]),
    defaultBranch: z.string(),
    protectionStrength: z.enum(["strong", "weak", "none"]),
    openPrCount: z.number().int().nonnegative(),
    lastWorkflow: z.object({
      name: z.string(), state: z.string(), conclusion: z.string().nullable(),
      startedAtIso: z.iso.datetime().nullish().catch(null),
      commitSha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i).nullish().catch(null),
      syncedAtIso: z.iso.datetime().nullish().catch(null),
    }).nullable(),
    signals: z.object({workflow: signalState, pullRequests: signalState, protection: signalState}).catch(recordedSignals).default(recordedSignals),
    totalWorkflowRuns: z.number().int().nonnegative().nullish().catch(null),
    openPrCountCapped: z.boolean().optional().catch(false),
  })).refine(rows => new Set(rows.map(row => row.id)).size === rows.length),
});
type Repository = z.output<typeof repositoryList>["repositories"][number];
type SignalKey = keyof Repository["signals"];
type Unreadable = {status: "unavailable"; reason: string; fix: string};
function unreadable(row: Repository, key: SignalKey): Unreadable | undefined {
  const state = row.signals[key];
  return state.status === "unavailable" ? state : undefined;
}

/** Shown in place of a number when GitHub couldn't be read, so a 0 or "none" is never invented. */
function Unavailable({issue}: {issue: Unreadable}) {
  return <span className="studio-repository-unavailable" title={`${issue.reason} ${issue.fix}`}>Unavailable</span>;
}
type Directory = {state: "loading" | "unavailable"} | {state: "ready"; rows: Repository[]};
const pageSize = 8;
const workflowFilters = [
  {id: "all", label: "All repositories", summary: "repositories", tone: "blue"},
  {id: "success", label: "Successful workflow", summary: "successful workflows", tone: "green"},
  {id: "failure", label: "Failed workflow", summary: "failed workflows", tone: "red"},
  {id: "unrecorded", label: "No workflow runs", summary: "without workflow runs", tone: "amber"},
] as const;
type WorkflowFilter = (typeof workflowFilters)[number]["id"];
type WorkflowSyncOrder = "" | "newest" | "oldest";

function compareWorkflowSync(a: Repository, b: Repository, order: Exclude<WorkflowSyncOrder, "">) {
  const left = a.lastWorkflow?.syncedAtIso;
  const right = b.lastWorkflow?.syncedAtIso;
  if (!left) return right ? 1 : 0;
  if (!right) return -1;
  const age = Date.parse(left) - Date.parse(right);
  return order === "oldest" ? age : -age;
}

function matchesWorkflow(row: Repository, filter: WorkflowFilter) {
  if (filter === "all") return true;
  // A repository GitHub couldn't be read for is not "without runs"; it is unknown.
  if (filter === "unrecorded") return row.lastWorkflow === null && !unreadable(row, "workflow");
  return row.lastWorkflow?.state === "completed" && row.lastWorkflow.conclusion === filter;
}

const workflowSyncTime = new Intl.DateTimeFormat(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

/** No workflow run to show: a quiet dash, never "Unavailable" (nothing failed to load; there is simply no run). */
function NoRun() {
  return <span className="studio-repository-none" title="No workflow run recorded"><span aria-hidden="true">—</span><span className="sr-only">No workflow run</span></span>;
}

function WorkflowCommit({ workflow, full = false }: { workflow: Repository["lastWorkflow"]; full?: boolean }) {
  const sha = workflow?.commitSha;
  return sha ? <code className="studio-repository-branch" title={full ? undefined : sha}>{full ? sha : sha.slice(0, 7)}</code> : <NoRun/>;
}

function WorkflowSync({ workflow }: { workflow: Repository["lastWorkflow"] }) {
  const sync = workflow?.syncedAtIso;
  return sync ? <time dateTime={sync}>{workflowSyncTime.format(new Date(sync))}</time> : <NoRun/>;
}

function RecordedWorkflow({workflow, directory = false, signal}: {workflow: Repository["lastWorkflow"]; directory?: boolean; signal?: Repository["signals"]["workflow"]}) {
  if (signal?.status === "unavailable") return <Unavailable issue={signal}/>;
  if (!workflow) return <span>{signal?.status === "live" ? "No workflow runs yet" : "No workflow recorded"}</span>;
  const passed = workflow.state === "completed" && workflow.conclusion === "success";
  const failed = workflow.state === "completed" && workflow.conclusion === "failure";
  const running = workflow.state === "in_progress";
  const queued = workflow.state === "queued";
  const indicator = passed ? <CircleCheck size={13} aria-hidden="true"/>
    : failed ? <TriangleAlert size={13} aria-hidden="true"/>
    : running || queued ? <Clock size={13} aria-hidden="true"/> : null;
  const recorded = workflow.conclusion ? runStateLabel("completed", workflow.conclusion) : `${workflow.state ? runStateLabel(workflow.state) : "State unavailable"} · No conclusion recorded`;
  const name = workflow.name || "Name unavailable";
  if (directory) {
    const outcome = passed ? "Passed" : failed ? "Failed" : running ? "In progress" : queued ? "Queued" : recorded;
    return <div className="studio-repository-workflow">
      <span className="studio-repository-workflow-outcome" data-outcome={passed ? "passed" : failed ? "failed" : undefined}>{indicator}{outcome}</span>
      <small>{name}</small>
    </div>;
  }
  return <div className="studio-repository-workflow">
    <span>{name}</span>
    <small>{indicator}<span>{recorded}</span></small>
  </div>;
}

function withSignal(row: Repository, key: SignalKey, value: ReactNode) {
  const issue = unreadable(row, key);
  return issue ? <Unavailable issue={issue}/> : value;
}

function openPrs(row: Repository) {
  return row.openPrCountCapped ? `${row.openPrCount}+` : row.openPrCount;
}

/** One line per distinct reason, so six repositories with the same cause read as one fix. */
function unreadableGroups(rows: Repository[]) {
  const groups = new Map<string, {issue: Unreadable; names: string[]}>();
  for (const row of rows) {
    const keys: SignalKey[] = ["workflow", "pullRequests", "protection"];
    for (const issue of keys.map(key => unreadable(row, key)).filter((i): i is Unreadable => !!i)) {
      const key = `${issue.reason}|${issue.fix}`;
      const group = groups.get(key) ?? {issue, names: []};
      if (!group.names.includes(row.displayName)) group.names.push(row.displayName);
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

const protectionTones = { strong: "green", weak: "amber", none: "muted" } as const;

function ProtectionPill({strength}: {strength: Repository["protectionStrength"]}) {
  return <span className="craft-pill" data-tone={protectionTones[strength]}>{strength}</span>;
}

const directoryColumns = [
  { id: "branch", title: "Default branch", cell: (row: Repository) => row.defaultBranch
    ? <code className="studio-repository-branch">{row.defaultBranch}</code> : "Unavailable" },
  { id: "commit", title: "Workflow commit", cell: (row: Repository) => withSignal(row, "workflow", <WorkflowCommit workflow={row.lastWorkflow}/>) },
  { id: "workflow", title: "Last workflow", cell: (row: Repository) => <RecordedWorkflow workflow={row.lastWorkflow} directory signal={row.signals.workflow}/> },
  { id: "provider", title: "Provider", cell: (row: Repository) => providers[row.provider] },
  { id: "protection", title: "Protection", cell: (row: Repository) => withSignal(row, "protection", <ProtectionPill strength={row.protectionStrength}/>) },
  { id: "pull-requests", title: "Open PRs", cell: (row: Repository) => withSignal(row, "pullRequests", openPrs(row)) },
  { id: "synced", title: "Workflow synced", cell: (row: Repository) => withSignal(row, "workflow", <WorkflowSync workflow={row.lastWorkflow}/>) },
] as const;

type DirectoryColumn = (typeof directoryColumns)[number]["id"];


export function RepositoryDirectoryView({active, canRead, onOpenLocal, onConnect, onRegister}: {
  active: boolean;
  canRead: boolean;
  onOpenLocal: () => void;
  onConnect?: () => void;
  /** Opens Settings → Git & PRs, where a repository from the connected GitHub installation is registered. */
  onRegister?: () => void;
}) {
  const [directory, setDirectory] = useState<Directory>({state: "loading"});
  const [section, setSection] = useState<"repositories" | "pulls">("repositories");
  const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState("");
  const [workflowFilter, setWorkflowFilter] = useState<WorkflowFilter>("all");
  /**
   * Repositories with at least one open pull request. The directory only records a count per repository,
   * not reviewers, so the sidebar's "review requested" hint narrows to these and says so honestly.
   */
  const [openPrsOnly, setOpenPrsOnly] = useState(false);
  const [reviewNote, setReviewNote] = useState(false);
  const reviewNoteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const apply = () => {
      if (!takeNavigationIntent("repository-workspace")) return;
      setOpenPrsOnly(true);
      setReviewNote(true);
      setPage(0);
    };
    apply();
    return subscribeNavigationIntent(apply);
  }, []);
  const [layout, setLayout] = useState<"list" | "grid">(() => { try { return globalThis.localStorage?.getItem("v19.repositories.layout") === "grid" ? "grid" : "list"; } catch { return "list"; } });
  const chooseLayout = (next: "list" | "grid") => { setLayout(next); try { globalThis.localStorage?.setItem("v19.repositories.layout", next); } catch { /* per-viewer convenience only */ } };
  const [syncOrder, setSyncOrder] = useState<WorkflowSyncOrder>("");
  const [hiddenColumns, setHiddenColumns] = useState<DirectoryColumn[]>([]);
  const visibleColumns = directoryColumns.filter(column => !hiddenColumns.includes(column.id));
  const filterCountId = useId();
  const searchField = useRef<HTMLInputElement>(null);
  useSearchShortcut(searchField, active && canRead);
  const [page, setPage] = useState(0);
  const [inspectedId, setInspectedId] = useState<string>();
  const localEditorButton = useRef<HTMLButtonElement>(null);
  const restoreLocalFocus = useRef(false);
  const directoryActive = useRef(active && canRead);
  directoryActive.current = active && canRead;
  const inspectorOpener = useRef<{button: HTMLButtonElement; config: typeof desktopClient.config; revision: number} | undefined>(undefined);
  function restoreInspectorFocus() {
    const opener = inspectorOpener.current;
    if (!directoryActive.current || !opener || opener.config !== desktopClient.config ||
      opener.revision !== desktopClient.getContextRevision()) return true;
    if (opener.button.isConnected) opener.button.focus({preventScroll: true});
    if (document.activeElement !== opener.button) searchField.current?.focus();
    return true;
  }

  useEffect(() => {
    if (active && restoreLocalFocus.current) {
      localEditorButton.current?.focus();
      restoreLocalFocus.current = false;
    }
  }, [active]);


  useEffect(() => {
    if (!active || !canRead) return;
    const config = desktopClient.config, revision = desktopClient.getContextRevision();
    let cancelled = false;
    const ownsRead = () => !cancelled && config === desktopClient.config && revision === desktopClient.getContextRevision();
    setDirectory({state: "loading"});
    setInspectedId(undefined);
    async function load() {
      try {
        const result = await desktopClient.listRepositories();
        const data = result.ok ? repositoryList.safeParse(result.data) : undefined;
        if (ownsRead()) setDirectory(data?.success ? {state: "ready", rows: data.data.repositories} : {state: "unavailable"});
      } catch {
        if (ownsRead()) setDirectory({state: "unavailable"});
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [active, canRead, refresh]);

  const rows = canRead && directory.state === "ready" ? directory.rows : [];
  // A workspace with no repository at all shows only the empty state: counts, filters and search have nothing to act on.
  const nothingRegistered = canRead && directory.state === "ready" && directory.rows.length === 0;
  const counts = workflowFilters.map(({id}) => rows.filter(row => matchesWorkflow(row, id)).length);
  const needle = query.trim().toLocaleLowerCase();
  const matching = rows.filter(row => (!provider || provider === row.provider)
    && (!openPrsOnly || row.openPrCount > 0)
    && matchesWorkflow(row, workflowFilter)
    && (`${row.displayName} ${row.defaultBranch}`.toLocaleLowerCase().includes(needle)
      || row.lastWorkflow?.commitSha?.toLowerCase().startsWith(needle)));
  if (syncOrder) matching.sort((a, b) => compareWorkflowSync(a, b, syncOrder));
  const reviewNoteVisible = reviewNote && openPrsOnly && canRead && directory.state === "ready";
  useEffect(() => {
    if (reviewNoteVisible && active) reviewNoteRef.current?.focus({preventScroll: false});
  }, [reviewNoteVisible, active]);
  const pageCount = Math.ceil(matching.length / pageSize);
  const safePage = Math.min(page, Math.max(0, pageCount - 1));
  const firstPageButton = Math.max(0, Math.min(safePage - 1, pageCount - 3));
  const pageButtons = Array.from({length: Math.min(3, pageCount)}, (_, index) => firstPageButton + index);
  const start = safePage * pageSize;
  const visible = matching.slice(start, start + pageSize);
  const inspected = rows.find(row => row.id === inspectedId);
  const issues = unreadableGroups(rows);
  const [cloneOpen, setCloneOpen] = useState(false);

  return <section aria-label="Repository directory" className="studio-repository-directory">
    <header className="studio-repository-heading">
      <div><h1>Repositories</h1><p>Connect and govern the source behind every release.</p></div>
      <div className="studio-repository-actions">
        {canRead && <button type="button" className="btn-secondary btn-quiet" aria-disabled={directory.state === "loading"}
          onClick={() => { if (active && directory.state !== "loading") { setDirectory({state: "loading"}); setRefresh(value => value + 1); } }}>
          <RefreshCw size={15} aria-hidden="true"/>Refresh directory
        </button>}
        {onConnect && <button type="button" className="btn-secondary btn-quiet" onClick={onConnect}>GitHub connection</button>}
        {canRead && <button type="button" className="btn-secondary" onClick={() => setCloneOpen(true)}>Clone to this computer</button>}
        <button ref={localEditorButton} type="button" className="btn-secondary" onClick={() => {restoreLocalFocus.current = true; onOpenLocal();}}>Open local editor</button>
        {onRegister && <button type="button" className="btn-primary" onClick={onRegister}>Register a repository</button>}
      </div>
    </header>
    {canRead && <div role="tablist" aria-label="Repositories or pull requests" className="studio-repository-sections mb-4 flex gap-1">
      <button type="button" role="tab" aria-selected={section === "repositories"} className={section === "repositories" ? "btn-secondary" : "btn-secondary btn-quiet"} onClick={() => setSection("repositories")}>Repositories</button>
      <button type="button" role="tab" aria-selected={section === "pulls"} className={section === "pulls" ? "btn-secondary" : "btn-secondary btn-quiet"} onClick={() => setSection("pulls")}>Pull requests</button>
    </div>}
    {canRead && section === "pulls" ? <PullRequestsPanel active={active} /> : <>
    {active && cloneOpen && <DesktopDialog label="Clone a repository to this computer" role="dialog" onClose={() => setCloneOpen(false)}>
      <h2 className="text-lg font-medium">Clone to this computer</h2>
      <p className="mb-4 mt-1 text-[13px] text-zinc-400">Copies a repository V19 can read into a folder on this computer, using a short-lived token.</p>
      <CloneRepositoryPanel />
      <div className="mt-4 flex justify-end"><button type="button" className="btn-secondary" onClick={() => setCloneOpen(false)}>Close</button></div>
    </DesktopDialog>}
    {canRead ? <>
      {directory.state === "ready" && !nothingRegistered && <>
        <div className="changes-brief repo-brief">
          <p className="changes-brief-headline" data-tone={counts[2] ? "red" : counts[1] ? "green" : undefined}>
            {counts[2] ? `${counts[2].toLocaleString()} of ${counts[0].toLocaleString()} ${counts[0] === 1 ? "repository" : "repositories"} ${counts[2] === 1 ? "has" : "have"} a failed workflow` : counts[1] && counts[1] === counts[0] ? `${counts[0] === 1 ? "The repository passes" : `All ${counts[0].toLocaleString()} repositories pass`} the latest workflow` : `${counts[0].toLocaleString()} ${counts[0] === 1 ? "repository" : "repositories"}`}
            <small>latest workflow per repository</small>
          </p>
          {rows.length > 0 && rows.length <= 60 && <span className="repo-brief-pips" aria-hidden="true">
            {rows.map(row => <i key={row.id} title={`${row.displayName}: ${matchesWorkflow(row, "failure") ? "latest workflow failed" : matchesWorkflow(row, "success") ? "latest workflow passed" : "no pass or fail to show"}`} data-tone={matchesWorkflow(row, "failure") ? "red" : matchesWorkflow(row, "success") ? "green" : "muted"}/>)}
          </span>}
          <dl className="changes-brief-facts" aria-label="Loaded repository summary">
            {workflowFilters.map(({id, summary, tone, label}, index) => <div key={id} data-tone={counts[index] && id !== "all" && id !== "success" ? tone : undefined} data-active={workflowFilter === id || undefined}>
              <dt>{summary.charAt(0).toUpperCase() + summary.slice(1)}</dt>
              <dd>{counts[index].toLocaleString()}</dd>
              <button type="button" aria-label={id === "all" ? "Filter to all repositories" : `Filter to: ${label}`} aria-pressed={workflowFilter === id} onClick={() => {setWorkflowFilter(id); setPage(0);}}/>
            </div>)}
          </dl>
        </div>
        <div role="group" aria-label="Recorded workflow filter" className="studio-repository-filters">
          {workflowFilters.map(({id, label}, index) => <button key={id} type="button" aria-pressed={workflowFilter === id}
            aria-label={label} aria-describedby={`${filterCountId}-${id}`} onClick={() => {setWorkflowFilter(id); setPage(0);}}>
            {label}
            <span aria-hidden="true">{counts[index].toLocaleString()}</span>
            <span id={`${filterCountId}-${id}`} className="sr-only">{counts[index].toLocaleString()} loaded</span>
          </button>)}
        </div>
      </>}
      {!nothingRegistered && <div className="studio-repository-toolbar">
        <label><Search aria-hidden="true" size={16}/><input ref={searchField} type="search" placeholder="Search repositories, branches, or commits" aria-label="Search repositories" aria-keyshortcuts="/" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }}/><kbd aria-hidden="true">/</kbd></label>
        <div className="studio-repository-select">
          <ChevronDown size={14} aria-hidden="true"/>
          <select aria-label="Provider" value={provider} onChange={event => { setProvider(event.target.value); setPage(0); }}>
            <option value="">Provider</option>
            {Object.entries(providers).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        <button type="button" className="btn-secondary" aria-pressed={openPrsOnly}
          onClick={() => { setOpenPrsOnly(value => !value); setReviewNote(false); setPage(0); }}>
          With open pull requests
        </button>
        <div className="studio-repository-table-tools">
          <details className="studio-repository-columns" onKeyDown={event => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing || !event.currentTarget.open) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }}>
            <summary className="btn-secondary"><Columns3 size={14} aria-hidden="true"/>Columns</summary>
            <fieldset>
              <legend>Visible columns</legend>
              {directoryColumns.map(({id, title}) => <label key={id}>
                <input type="checkbox" checked={!hiddenColumns.includes(id)} onChange={event => {
                  const shown = event.target.checked;
                  setHiddenColumns(current => shown ? current.filter(column => column !== id) : [...current, id]);
                }}/>{title}
              </label>)}
              <button type="button" className="btn-secondary" onClick={() => setHiddenColumns([])}>Show all columns</button>
            </fieldset>
          </details>
          <div className="studio-repository-layout" role="group" aria-label="Repository layout">
            <button type="button" aria-pressed={layout === "list"} aria-label="List view" title="List view" onClick={() => chooseLayout("list")}><List size={15} aria-hidden="true"/></button>
            <button type="button" aria-pressed={layout === "grid"} aria-label="Grid view" title="Grid view" onClick={() => chooseLayout("grid")}><LayoutGrid size={15} aria-hidden="true"/></button>
          </div>
          <div className="studio-repository-select">
            <ChevronDown size={14} aria-hidden="true"/>
            <select aria-label="Sort by recorded workflow sync" value={syncOrder} onChange={event => {
              const order = event.target.value;
              setSyncOrder(order === "newest" || order === "oldest" ? order : "");
              setPage(0);
            }}>
              <option value="">Last sync</option>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </div>
        </div>
      </div>}
      {reviewNoteVisible && <div ref={reviewNoteRef} tabIndex={-1} role="status" className="studio-repository-access-note">
        <span>Looking for pull requests waiting for your review: showing repositories with open pull requests. This directory records only how many are open, so open a repository's pull requests in V19 Code to see which ones request you.</span>
        <button type="button" className="btn-secondary" onClick={() => { setReviewNote(false); setOpenPrsOnly(false); setPage(0); }}>Show all repositories</button>
        <button type="button" className="btn-secondary" aria-label="Dismiss review note" onClick={() => setReviewNote(false)}>Dismiss</button>
      </div>}
      {directory.state === "ready" && issues.length > 0 && <div role="status" className="studio-repository-access-note studio-repository-unreadable" aria-label="Data GitHub could not provide">
        <TriangleAlert size={15} aria-hidden="true"/>
        <ul>{issues.map(({issue, names}) => <li key={`${issue.reason}|${issue.fix}`}>
          <strong>{names.length === 1 ? names[0] : `${names.length} repositories`}: </strong>{issue.reason} <span>{issue.fix}</span>
        </li>)}</ul>
      </div>}
      {directory.state === "loading" && <SkeletonRows rows={6} label="Loading repositories…" />}
      {directory.state === "unavailable" && <p role="alert" className="craft-state" data-tone="amber">Repository directory is unavailable. Refresh to try again.</p>}
      {directory.state === "ready" && <>
        {layout === "grid" && <ul className="studio-repository-grid" aria-label="Loaded repository cards">{visible.map(row => <li key={row.id}>
          <div className="studio-repository-name"><GitBranch aria-hidden="true" size={16}/><div>
            <strong>{row.displayName.split("/").pop() || row.displayName}</strong>
            <small>{row.displayName}</small>
          </div></div>
          <dl>{visibleColumns.map(column => <div key={column.id}><dt>{column.title}</dt><dd>{column.cell(row)}</dd></div>)}</dl>
          <button type="button" className="btn-secondary" aria-label={`Inspect ${row.displayName}`} onClick={event => {
            inspectorOpener.current = {button: event.currentTarget, config: desktopClient.config, revision: desktopClient.getContextRevision()};
            setInspectedId(row.id);
          }}>Inspect</button>
        </li>)}</ul>}
        {layout === "list" && rows.length > 0 && <div className="studio-repository-table" role="region" aria-label="Loaded repository rows" tabIndex={0}>
          <table style={{minWidth: 320 + visibleColumns.length * 80}}>
            <thead><tr>
              <th scope="col">Repository</th>
              {visibleColumns.map(({id, title}) => <th key={id} scope="col"
                aria-sort={id === "synced" && syncOrder ? (syncOrder === "newest" ? "descending" : "ascending") : undefined}>{title}</th>)}
              <th scope="col"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>{visible.map(row => <tr key={row.id} className="studio-repository-row" onClick={event => {
              // A press anywhere on the row opens its details, except on its own controls and links.
              if ((event.target as HTMLElement).closest("button, a, input, select, textarea")) return;
              const inspect = event.currentTarget.querySelector<HTMLButtonElement>("button[data-inspect]");
              if (!inspect) return;
              inspectorOpener.current = {button: inspect, config: desktopClient.config, revision: desktopClient.getContextRevision()};
              setInspectedId(row.id);
            }}>
              <td><div className="studio-repository-name"><GitBranch aria-hidden="true" size={16}/><div>
                <strong>{row.displayName.split("/").pop() || row.displayName}</strong>
                <small>{row.displayName}</small>
              </div></div></td>
              {visibleColumns.map(column => <td key={column.id}>{column.cell(row)}</td>)}
              <td><button type="button" data-inspect className="btn-secondary" aria-label={`Inspect ${row.displayName}`} onClick={event => {
                inspectorOpener.current = {button: event.currentTarget, config: desktopClient.config, revision: desktopClient.getContextRevision()};
                setInspectedId(row.id);
              }}>Inspect</button></td>
            </tr>)}</tbody>
          </table>
        </div>}
        {!visible.length && rows.length > 0 && <p role="status" className="craft-empty-line">No matching repositories.</p>}
        {!rows.length && <CraftEmpty figure="repositories" title="No repositories registered yet" action={onRegister ? <button type="button" className="btn-secondary" onClick={onRegister}>Register a repository</button> : undefined}>{`Connecting GitHub lets V19 read your repositories; register each one V19 should govern${onRegister ? "" : " (an owner or admin does this in Settings → Git & PRs)"}. If GitHub isn't connected yet, connect it first.`}</CraftEmpty>}
        {!!visible.length && <div className="studio-repository-page-row">
          <p aria-live="polite">Showing {start + 1}–{start + visible.length} of {matching.length} matching repositories</p>
          {pageCount > 1 && <nav aria-label="Repository pages" className="studio-repository-pages">
            <button type="button" className="btn-secondary" aria-label="Previous" aria-disabled={safePage === 0}
              onClick={() => { if (safePage > 0) setPage(safePage - 1); }}><ArrowLeft size={15} aria-hidden="true"/></button>
            {pageButtons.map(index => <button key={index} type="button" aria-label={`Page ${index + 1} of ${pageCount}`}
              aria-current={index === safePage ? "page" : undefined} onClick={() => setPage(index)}>{index + 1}</button>)}
            <button type="button" className="btn-secondary" aria-label="Next" aria-disabled={safePage + 1 >= pageCount}
              onClick={() => { if (safePage + 1 < pageCount) setPage(safePage + 1); }}><ArrowRight size={15} aria-hidden="true"/></button>
          </nav>}
        </div>}
        <p className="studio-repository-access-note"><ShieldCheck size={15} aria-hidden="true"/>Repository access does not grant deployment permission.</p>
      </>}
    </> : <p role="status">The current session cannot read the repository directory.</p>}
    {active && inspected && <DesktopDialog label={`Repository details for ${inspected.displayName}`} role="dialog" isolate overlayClassName="studio-repository-inspector" restoreFocus={restoreInspectorFocus} onClose={() => setInspectedId(undefined)}>
      <h2 className="wrap-break-word text-lg font-medium">{inspected.displayName}</h2>
      <dl className="studio-repository-inspector-facts">
        <div><dt>Provider</dt><dd>{providers[inspected.provider]}</dd></div>
        <div><dt>Default branch</dt><dd>{inspected.defaultBranch ? <code className="studio-repository-branch">{inspected.defaultBranch}</code> : "Unavailable"}</dd></div>
        <div><dt>Protection</dt><dd>{withSignal(inspected, "protection", <ProtectionPill strength={inspected.protectionStrength}/>)}</dd></div>
        <div><dt>Open PRs</dt><dd>{withSignal(inspected, "pullRequests", openPrs(inspected))}</dd></div>
      </dl>
      <section className="studio-repository-inspector-workflow" aria-label="Last workflow">
        <h3>Last workflow</h3>
        <RecordedWorkflow workflow={inspected.lastWorkflow} signal={inspected.signals.workflow}/>
        {inspected.totalWorkflowRuns !== null && inspected.totalWorkflowRuns !== undefined && <p className="studio-repository-workflow-time">{inspected.totalWorkflowRuns.toLocaleString()} workflow runs on GitHub</p>}
        <dl className="studio-repository-inspector-facts">
          <div><dt>Workflow commit</dt><dd><WorkflowCommit workflow={inspected.lastWorkflow} full/></dd></div>
          <div><dt>Workflow synced</dt><dd><WorkflowSync workflow={inspected.lastWorkflow}/></dd></div>
        </dl>
        {inspected.lastWorkflow && <p className="studio-repository-workflow-time">Workflow started
          {inspected.lastWorkflow.startedAtIso
            ? <time dateTime={inspected.lastWorkflow.startedAtIso}>{new Date(inspected.lastWorkflow.startedAtIso).toLocaleString()}</time>
            : <span>Time unavailable</span>}
        </p>}
      </section>
      <InV19Panel repositoryId={inspected.id}/>
      <button type="button" className="btn-secondary mt-4" onClick={() => setInspectedId(undefined)}>Close repository details</button>
    </DesktopDialog>}
    </>}
  </section>;
}
