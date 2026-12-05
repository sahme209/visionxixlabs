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

export function AgentBuildWorkspace({ actions, live, onHide }: { actions: readonly BuildWorkspaceAction[]; live: boolean; onHide?: () => void }) {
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
