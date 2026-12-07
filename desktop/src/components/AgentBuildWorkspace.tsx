import { useEffect, useMemo, useRef, useState } from "react";
import { FileCode2, FolderOpen, GitBranch, GitPullRequest, PanelRightClose } from "lucide-react";
import { FileDiff } from "./FileDiff";
import "./AgentBuildWorkspace.css";

/** Build-mode work the Agent already ran on its own v19/ branch. Recorded results only; nothing here writes or retries. */
export interface BuildWorkspaceAction { id: string; toolName: string; status: string; argsJson: unknown; resultJson?: unknown; createdAt?: string }

const BUILD_TOOLS = new Set(["create_github_branch", "commit_github_file", "commit_github_files", "open_github_pull_request"]);
export const isBuildWorkspaceAction = (action: { toolName: string }) => BUILD_TOOLS.has(action.toolName);

export interface BuildFile { path: string; before: string | null; after: string; repository: string; branch: string; actionId: string; order: number }
export interface BuildWorkspaceState { repository: string | null; branch: string | null; baseBranch: string | null; pullRequest: { number: number; href: string } | null; files: BuildFile[] }

const record = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

/** Pure: the latest content of every file the Agent wrote, in the order it wrote them. */
export function buildWorkspaceState(actions: readonly BuildWorkspaceAction[]): BuildWorkspaceState {
  const files = new Map<string, BuildFile>();
  let repository: string | null = null, branch: string | null = null, baseBranch: string | null = null;
  let pullRequest: BuildWorkspaceState["pullRequest"] = null;
  let order = 0;
  for (const action of actions) {
    if (action.status !== "executed" || !isBuildWorkspaceAction(action)) continue;
    const args = record(action.argsJson), result = record(action.resultJson);
    if (!args || typeof args.repositoryFullName !== "string" || !REPOSITORY.test(args.repositoryFullName)) continue;
    const repo = args.repositoryFullName;
    if (action.toolName === "create_github_branch" && typeof args.newBranchName === "string") {
      repository = repo; branch = args.newBranchName; baseBranch = typeof args.baseBranch === "string" ? args.baseBranch : baseBranch;
    } else if (action.toolName === "open_github_pull_request" && result && typeof result.number === "number" && Number.isSafeInteger(result.number) && result.number > 0) {
      const href = `https://github.com/${repo}/pull/${result.number}`;
      if (result.htmlUrl === href) pullRequest = { number: result.number, href };
      repository = repo;
      if (typeof args.head === "string") branch = args.head;
      if (typeof args.base === "string") baseBranch = args.base;
    } else if ((action.toolName === "commit_github_file" || action.toolName === "commit_github_files") && typeof args.branch === "string") {
      repository = repo; branch = args.branch;
      const review = record(args._review);
      const written = action.toolName === "commit_github_file"
        ? (typeof args.path === "string" && typeof args.content === "string" ? [{ path: args.path, content: args.content, before: review?.kind === "github_file" && typeof review.baseContent === "string" ? review.baseContent : null }] : [])
        : (Array.isArray(args.files) ? args.files : []).flatMap((value, index) => {
          const file = record(value);
          if (!file || typeof file.path !== "string" || typeof file.content !== "string") return [];
          const reviewed = review?.kind === "github_files" && Array.isArray(review.files) ? record(review.files[index]) : null;
          return [{ path: file.path, content: file.content, before: reviewed?.path === file.path && typeof reviewed.baseContent === "string" ? reviewed.baseContent : null }];
        });
      for (const file of written) {
        const earlier = files.get(file.path);
        // Keep the original base so the diff always shows the whole change on this branch.
        files.set(file.path, { path: file.path, before: earlier ? earlier.before : file.before, after: file.content, repository: repo, branch: args.branch, actionId: action.id, order: ++order });
      }
    }
  }
  return { repository, branch, baseBranch, pullRequest, files: [...files.values()] };
}

/** Lines added and removed between two versions, counted the way a diff summary does (by matching lines). */
export function lineChangeCounts(before: string | null, after: string): { added: number; removed: number } {
  const split = (text: string) => text === "" ? [] : text.replace(/\n$/, "").split("\n");
  const oldLines = before === null ? [] : split(before), newLines = split(after);
  const remaining = new Map<string, number>();
  for (const line of oldLines) remaining.set(line, (remaining.get(line) ?? 0) + 1);
  let kept = 0;
  for (const line of newLines) {
    const count = remaining.get(line) ?? 0;
    if (count > 0) { remaining.set(line, count - 1); kept += 1; }
  }
  return { added: newLines.length - kept, removed: oldLines.length - kept };
}

export type BuildWriteEvent =
  | { actionId: string; createdAt: string | null; kind: "branch"; repository: string; branch: string; baseBranch: string | null }
  | { actionId: string; createdAt: string | null; kind: "files"; repository: string; branch: string; files: Array<{ path: string; isNew: boolean; added: number; removed: number }> }
  | { actionId: string; createdAt: string | null; kind: "pull_request"; repository: string; number: number; href: string };

/** Pure: one chat card per write the Agent ran, like the "Edited file +12 −3" cards in Cursor or Claude. */
export function buildWriteEvents(actions: readonly BuildWorkspaceAction[]): BuildWriteEvent[] {
  const events: BuildWriteEvent[] = [];
  const latest = new Map<string, string>();
  for (const action of actions) {
    if (action.status !== "executed" || !isBuildWorkspaceAction(action)) continue;
    const single = buildWorkspaceState([action]);
    const createdAt = typeof action.createdAt === "string" ? action.createdAt : null;
    if (!single.repository) continue;
    if (action.toolName === "create_github_branch" && single.branch) {
      events.push({ actionId: action.id, createdAt, kind: "branch", repository: single.repository, branch: single.branch, baseBranch: single.baseBranch });
    } else if (action.toolName === "open_github_pull_request" && single.pullRequest) {
      events.push({ actionId: action.id, createdAt, kind: "pull_request", repository: single.repository, number: single.pullRequest.number, href: single.pullRequest.href });
    } else if (single.files.length > 0 && single.branch) {
      events.push({ actionId: action.id, createdAt, kind: "files", repository: single.repository, branch: single.branch, files: single.files.map(file => {
        // A second write to the same file is measured against the Agent's previous version, not the base.
        const before = latest.has(file.path) ? latest.get(file.path)! : file.before;
        latest.set(file.path, file.after);
        return { path: file.path, isNew: before === null || before === "", ...lineChangeCounts(before, file.after) };
      }) });
    }
  }
  return events;
}

interface TreeNode { name: string; path: string; children: TreeNode[]; file?: BuildFile }
function fileTree(files: readonly BuildFile[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", children: [] };
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const parts = file.path.split("/").filter(Boolean);
    let node = root;
    parts.forEach((part, index) => {
      const path = parts.slice(0, index + 1).join("/");
      let child = node.children.find(entry => entry.name === part && (index === parts.length - 1) === Boolean(entry.file));
      if (!child) { child = { name: part, path, children: [], ...(index === parts.length - 1 ? { file } : {}) }; node.children.push(child); }
      node = child;
    });
  }
  const sort = (nodes: TreeNode[]): TreeNode[] => nodes.sort((a, b) => Number(Boolean(a.file)) - Number(Boolean(b.file)) || a.name.localeCompare(b.name)).map(node => ({ ...node, children: sort(node.children) }));
  return sort(root.children);
}

function lineStats(file: BuildFile) {
  const after = file.after.split("\n").length;
  if (file.before === null || file.before === "") return { label: "new", tone: "text-emerald-400" };
  return { label: `${after} lines`, tone: "text-zinc-500" };
}

export function AgentBuildWorkspace({ actions, live, onHide, focus }: { actions: readonly BuildWorkspaceAction[]; live: boolean; onHide?: () => void; focus?: { path: string; nonce: number } | null }) {
  const state = useMemo(() => buildWorkspaceState(actions), [actions]);
  const tree = useMemo(() => fileTree(state.files), [state.files]);
  const newest = state.files.reduce<BuildFile | null>((latest, file) => !latest || file.order > latest.order ? file : latest, null);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<"changes" | "file">("changes");
  const followNewest = useRef(true);
  const lastNewest = useRef<string | null>(null);
  useEffect(() => {
    const key = newest ? `${newest.path}:${newest.order}` : null;
    if (key === lastNewest.current) return;
    lastNewest.current = key;
    // Like an IDE following the agent: open each file as it is written, until the person picks one.
    if (newest && (followNewest.current || !selected)) setSelected(newest.path);
  }, [newest, selected]);
  useEffect(() => {
    // A file card in the chat was clicked: open that file's changes and stop following new writes.
    if (!focus) return;
    followNewest.current = false;
    setSelected(focus.path);
    setView("changes");
  }, [focus]);
  const file = state.files.find(entry => entry.path === selected) ?? newest;
  const isNew = file ? file.before === null || file.before === "" : false;

  return (
    <section aria-label="Build workspace" className="agent-build-workspace flex min-h-0 min-w-0 flex-1 flex-col border-l border-white/8 bg-axiom-bg">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-white/8 px-4 py-2.5 text-xs text-zinc-400">
        <span className="flex items-center gap-1.5 font-medium text-zinc-200"><FolderOpen size={14} aria-hidden="true" />{state.repository ?? "Workspace"}</span>
        {state.branch && <span className="flex items-center gap-1.5 font-mono text-[11px]"><GitBranch size={13} aria-hidden="true" />{state.branch}{state.baseBranch && <span className="text-zinc-600"> ← {state.baseBranch}</span>}</span>}
        {state.pullRequest && <a data-help-id="agent.build.pull-request" href={state.pullRequest.href} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-zinc-200 underline underline-offset-4"><GitPullRequest size={13} aria-hidden="true" />Pull request #{state.pullRequest.number}</a>}
        <span className="ml-auto flex items-center gap-3">
          {live
            ? <span role="status" className="flex items-center gap-1.5 text-emerald-300"><span className="agent-build-live-dot" aria-hidden="true" />Building</span>
            : <span role="status" className="text-zinc-500">{state.files.length} {state.files.length === 1 ? "file" : "files"} changed</span>}
          {onHide && <button data-help-id="agent.build.hide" type="button" onClick={onHide} aria-label="Hide build workspace" title="Hide build workspace" className="rounded-md p-1 text-zinc-400 hover:bg-white/5 hover:text-zinc-200"><PanelRightClose size={15} aria-hidden="true" /></button>}
        </span>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Changed files" className="agent-build-tree w-60 shrink-0 overflow-auto border-r border-white/8 py-2 text-[13px]">
          {tree.length === 0
            ? <p className="px-4 py-3 text-xs leading-5 text-zinc-500">{live ? "Files appear here as the Agent writes them." : "No files written yet."}</p>
            : <TreeList nodes={tree} depth={0} selected={file?.path ?? null} onSelect={path => { followNewest.current = path === newest?.path; setSelected(path); }} />}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {file ? <>
            <div className="flex items-center gap-3 border-b border-white/8 px-4 py-2">
              <p className="min-w-0 truncate font-mono text-xs text-zinc-200">{file.path}</p>
              {isNew && <span className="rounded border border-emerald-400/30 px-1.5 text-[10px] text-emerald-300">new file</span>}
              <div role="tablist" aria-label="File view" className="ml-auto flex gap-1 text-xs">
                {(["changes", "file"] as const).map(option => <button key={option} data-help-id={`agent.build.view-${option}`} type="button" role="tab" aria-selected={view === option} onClick={() => setView(option)} className={`rounded-md px-2.5 py-1 ${view === option ? "bg-white/8 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}>{option === "changes" ? "Changes" : "File"}</button>)}
              </div>
            </div>
            <div className="agent-build-editor min-h-0 flex-1 overflow-auto p-4">
              {view === "changes" && !isNew && file.before !== null
                ? <FileDiff before={file.before} after={file.after} label={`Changes to ${file.path}`} unchangedMessage="This write left the file unchanged." />
                : <CodeView text={file.after} label={`Contents of ${file.path}`} added={isNew} />}
            </div>
          </> : <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-zinc-500">
            <div><FileCode2 size={28} className="mx-auto mb-3 text-zinc-600" aria-hidden="true" /><p>{live ? "The Agent is working. Files open here as they are written." : "Ask the Agent to build something to see files here."}</p></div>
          </div>}
        </div>
      </div>
      <footer className="border-t border-white/8 px-4 py-2 text-[11px] text-zinc-500">Work on v19/ branches runs right away. Merging, staging and production wait for an approval.</footer>
    </section>
  );
}

function TreeList({ nodes, depth, selected, onSelect }: { nodes: TreeNode[]; depth: number; selected: string | null; onSelect: (path: string) => void }) {
  return <ul role={depth === 0 ? "tree" : "group"} aria-label={depth === 0 ? "Changed files" : undefined}>
    {nodes.map(node => <li key={node.path} role="treeitem" aria-selected={node.file ? node.path === selected : undefined} aria-expanded={node.file ? undefined : true}>
      {node.file
        ? <button data-help-id="agent.build.file" type="button" onClick={() => onSelect(node.path)} style={{ paddingLeft: 12 + depth * 14 }} className={`flex w-full items-center gap-2 py-1 pr-3 text-left ${node.path === selected ? "bg-white/7 text-zinc-100" : "text-zinc-400 hover:bg-white/4 hover:text-zinc-200"}`}>
          <FileCode2 size={13} className="shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{node.name}</span><span className={`text-[10px] ${lineStats(node.file).tone}`}>{lineStats(node.file).label === "new" ? "A" : "M"}</span>
        </button>
        : <><p style={{ paddingLeft: 12 + depth * 14 }} className="flex items-center gap-2 py-1 text-zinc-500"><FolderOpen size={13} aria-hidden="true" />{node.name}</p><TreeList nodes={node.children} depth={depth + 1} selected={selected} onSelect={onSelect} /></>}
    </li>)}
  </ul>;
}

function CodeView({ text, label, added }: { text: string; label: string; added: boolean }) {
  const lines = text.split("\n").slice(0, 4000);
  return <div tabIndex={0} aria-label={label} className="overflow-auto rounded-lg border border-white/6 bg-black/30 font-mono text-[12px] leading-5">
    {lines.map((line, index) => <div key={index} className={`flex ${added ? "bg-emerald-400/5" : ""}`}><span className="w-12 shrink-0 select-none pr-3 text-right text-zinc-600">{index + 1}</span><span className="whitespace-pre text-zinc-200">{line || " "}</span></div>)}
  </div>;
}

/** A write the Agent ran, shown inline in the chat. File rows open that file's changes in the build workspace. */
export function BuildWriteCard({ event, onOpenFile }: { event: BuildWriteEvent; onOpenFile?: (path: string) => void }) {
  if (event.kind === "branch") {
    return <div className="agent-write-card" role="group" aria-label="Branch created">
      <GitBranch size={13} aria-hidden="true" /><span>Created branch <code>{event.branch}</code>{event.baseBranch ? <> from <code>{event.baseBranch}</code></> : null}</span>
    </div>;
  }
  if (event.kind === "pull_request") {
    return <div className="agent-write-card" role="group" aria-label="Pull request opened">
      <GitPullRequest size={13} aria-hidden="true" /><span>Opened <a href={event.href} target="_blank" rel="noreferrer">pull request #{event.number}</a></span>
    </div>;
  }
  return <div className="agent-write-card agent-write-card-files" role="group" aria-label={`Committed ${event.files.length} file${event.files.length === 1 ? "" : "s"} to ${event.branch}`}>
    <ul>
      {event.files.map(file => <li key={file.path}>
        <button data-help-id="agent.build.chat-file" type="button" disabled={!onOpenFile} onClick={() => onOpenFile?.(file.path)} title={`Open ${file.path} in the build workspace`}>
          <FileCode2 size={13} aria-hidden="true" />
          <span className="agent-write-card-verb">{file.isNew ? "Created" : "Edited"}</span>
          <span className="agent-write-card-path">{file.path}</span>
          <span className="agent-write-card-added" aria-label={`${file.added} lines added`}>+{file.added}</span>
          <span className="agent-write-card-removed" aria-label={`${file.removed} lines removed`}>−{file.removed}</span>
        </button>
      </li>)}
    </ul>
  </div>;
}

/** Pure: place each write card between the chat turns it happened between, by time. Undated cards go last. */
export function interleaveWrites<T extends { createdAt?: string | null }>(turns: readonly T[], events: readonly BuildWriteEvent[]): Array<{ kind: "turn"; turn: T } | { kind: "write"; event: BuildWriteEvent }> {
  const time = (value: string | null | undefined) => { const parsed = value ? Date.parse(value) : NaN; return Number.isFinite(parsed) ? parsed : null; };
  const pending = [...events];
  const output: Array<{ kind: "turn"; turn: T } | { kind: "write"; event: BuildWriteEvent }> = [];
  for (const turn of turns) {
    const turnTime = time(turn.createdAt);
    if (turnTime !== null) {
      while (pending.length > 0) {
        const eventTime = time(pending[0].createdAt);
        if (eventTime === null || eventTime > turnTime) break;
        output.push({ kind: "write", event: pending.shift()! });
      }
    }
    output.push({ kind: "turn", turn });
  }
  for (const event of pending) output.push({ kind: "write", event });
  return output;
}

/**
 * Pure: where "Rewind code to before this message" would act — the Agent work branch of the first
 * file write after the message. Null when nothing was written after it, or it was not an Agent
 * v19/ branch (the main branch is never rewound from here).
 */
export function rewindTargetAfter(turnCreatedAt: string | null | undefined, events: readonly BuildWriteEvent[]): { repository: string; branch: string; before: string; files: number } | null {
  const turnTime = turnCreatedAt ? Date.parse(turnCreatedAt) : NaN;
  if (!Number.isFinite(turnTime)) return null;
  const after = events.filter(event => event.kind === "files" && event.createdAt !== null && Date.parse(event.createdAt) > turnTime) as Array<Extract<BuildWriteEvent, { kind: "files" }>>;
  const first = after[0];
  if (!first || !/^(v19|axiom)\/./.test(first.branch)) return null;
  const files = new Set(after.filter(event => event.repository === first.repository && event.branch === first.branch).flatMap(event => event.files.map(file => file.path)));
  return { repository: first.repository, branch: first.branch, before: new Date(turnTime).toISOString(), files: files.size };
}
