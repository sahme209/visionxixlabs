"use client";

import { EXCEPTION_ERROR_TEXT } from "@/lib/integrations/forgejo/exceptionReason";
import { useRouter } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import { GitBranch, GitMerge, GitPullRequest, Sparkles, Check, Copy, Plus, FilePen, ListOrdered, Clock } from "lucide-react";
import { hasChangeTicket } from "@/lib/integrations/forgejo/mergeCheck";
import { MAX_RANGE_LINES, suggestionTemplate } from "@/lib/integrations/forgejo/suggestions";
import { SavedReplies } from "./CodeCollabBits";

/**
 * Interactive parts of the V19 Code pages. They talk to
 * /api/dashboard/forgejo-code/* and the existing merge-approvals route;
 * the server token never reaches the browser.
 */

export function CopyText({ text, label, icon, compact = false }: { text: string; label: string; icon?: ReactNode; compact?: boolean }) {
  const [done, setDone] = useState(false);
  const copy = () => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => {}); };
  if (compact) {
    return (
      <button type="button" onClick={copy} aria-label={done ? "Copied" : label} title={label} className="inline-flex h-full items-center px-1.5 py-1 text-zinc-400 hover:bg-white/5 hover:text-white">
        {done ? <Check aria-hidden className="h-3.5 w-3.5 text-emerald-300" /> : <Copy aria-hidden className="h-3.5 w-3.5" />}
      </button>
    );
  }
  return (
    <button type="button" onClick={copy} className="cockpit-btn cockpit-btn-sm gap-1.5" title={text}>
      {done ? <Check aria-hidden className="h-3.5 w-3.5 text-emerald-300" /> : icon}
      <span>{done ? "Copied" : label}</span>
    </button>
  );
}

export function BranchPicker({ branches, current, hrefFor }: { branches: Array<{ name: string; protected: boolean; tag?: boolean }>; current: string; hrefFor: Record<string, string> }) {
  const router = useRouter();
  return (
    <label className="inline-flex items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-2.5 py-1 text-xs text-zinc-200">
      <GitBranch aria-hidden className="h-3.5 w-3.5 text-zinc-400" />
      <span className="sr-only">Branch</span>
      <select value={current} onChange={(event) => { const href = hrefFor[event.target.value]; if (href) router.push(href); }} className="max-w-[14rem] bg-transparent text-xs text-zinc-100 outline-none">
        {branches.some((branch) => branch.name === current) ? null : <option value={current}>{current}</option>}
        {branches.map((branch) => <option key={branch.name} value={branch.name} className="bg-zinc-900">{branch.name}{branch.protected ? " (protected)" : ""}{branch.tag ? " (tag)" : ""}</option>)}
      </select>
    </label>
  );
}

const MERGE_ERROR: Record<string, string> = {
  head_changed: "Someone pushed after this page loaded. Reload to review the new commits.",
  merge_check_not_passing: "V19's merge check isn't passing for this commit yet.",
  merge_style_not_allowed: "The repository doesn't allow that merge style for this pull request. Choose one it allows.",
  unsigned_commits: "The target branch requires signed commits, and not every commit here is verified as signed.",
  server_cannot_sign: "The target branch requires signed commits, but the server has no signing key, so it refuses every merge into it. An admin of the server needs to set one up.",
  has_conflicts: "This branch has conflicts with the target branch. Resolve them first.",
  pull_request_closed: "This pull request is already closed.",
  forgejo_conflict: "The server refused the merge (its branch protection or a new push). Reload and check.",
  forgejo_write_denied: "V19's token can't merge here. Give it write access to the repository.",
  forbidden_role: "Your role can't merge. Ask an owner, admin or operator.",
  forgejo_auth_failed: "The server rejected V19's token.",
};

const QUEUE_ERROR: Record<string, string> = {
  ...MERGE_ERROR,
  already_queued: "It's already in the merge queue.",
  not_queued: "It isn't in the merge queue any more. Reload to see where it went.",
  migration_pending: "The merge queue isn't switched on for this workspace yet.",
  auto_merge_on: "Merge when ready is already on for this pull request.",
  too_many_waiting: "50 pull requests in this workspace are already set to merge when ready. Switch one off first.",
  not_waiting: "Merge when ready isn't on any more. Reload to see what happened.",
};

export function MergeBox({ repository, number, headSha, headRef, baseRef, canMerge, ready, queueReady, blockedText, defaultStyle = "merge", queue = null, queueOffered = false, autoMerge = null, allowedStyles = ["merge", "squash", "rebase"] }: {
  repository: string; number: number; headSha: string; headRef: string; baseRef?: string; canMerge: boolean; ready: boolean; blockedText: string; defaultStyle?: "merge" | "squash" | "rebase";
  /** Ready for the merge queue: ready, or waiting only because the branch is behind (the queue brings it up to date). Defaults to `ready`. */
  queueReady?: boolean;
  /** The merge styles the repository allows for this pull request (linear history leaves out merge commits). */
  allowedStyles?: ReadonlyArray<"merge" | "squash" | "rebase">;
  /** Where it stands in the merge queue, when queued. */
  queue?: { line: string; position: number; total: number } | null;
  /** Offer "Add to merge queue" (the queue can be read for this repository). */
  queueOffered?: boolean;
  /** Set to merge when ready: who switched it on, what it waits on, and the days left. */
  autoMerge?: { byName: string; line: string; viaQueue: boolean; style: string; daysLeft: number } | null;
}) {
  const router = useRouter();
  const [style, setStyle] = useState<"merge" | "squash" | "rebase">(allowedStyles.includes(defaultStyle) ? defaultStyle : allowedStyles[0] ?? defaultStyle);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [viaQueue, setViaQueue] = useState(false);
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string } | { kind: "done"; restack: string }>({ kind: "idle" });
  const label = style === "squash" ? "Squash and merge" : style === "rebase" ? "Rebase and merge" : "Merge pull request";
  const target = baseRef ?? "the target branch";

  async function changeQueue(method: "POST" | "DELETE") {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/merge-queue", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(method === "POST" ? { repository, number, style, headSha, deleteBranch } : { repository, number }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) { setState({ kind: "idle" }); router.refresh(); return; }
    setState({ kind: "error", text: QUEUE_ERROR[body?.error] ?? "The merge queue didn't answer. Try again shortly." });
  }

  async function changeAutoMerge(method: "POST" | "DELETE") {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/auto-merge", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(method === "POST" ? { repository, number, style, headSha, deleteBranch, viaQueue: queueOffered && viaQueue } : { repository, number }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) { setState({ kind: "idle" }); router.refresh(); return; }
    const reasons = Array.isArray(body?.reasons) && body.reasons.length ? ` ${body.reasons.join("; ")}.` : "";
    setState({ kind: "error", text: (QUEUE_ERROR[body?.error] ?? "Merge when ready didn't answer. Try again shortly.") + reasons });
  }

  async function merge() {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/merge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, number, style, headSha, deleteBranch }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) { setState({ kind: "done", restack: typeof body.data?.restackSummary === "string" ? body.data.restackSummary : "" }); router.refresh(); return; }
    setState({ kind: "error", text: MERGE_ERROR[body?.error] ?? "The merge didn't go through. Try again shortly." });
    setConfirming(false);
  }

  if (state.kind === "done") return (
    <div role="status" className="space-y-1 text-[13px]">
      <p className="text-emerald-200">Merged. Refreshing…</p>
      {state.restack ? <p className="text-zinc-300">{state.restack}</p> : null}
    </div>
  );
  if (queue) return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-sky-400/30 bg-sky-400/[0.06] p-3">
        <ListOrdered aria-hidden className="h-4 w-4 shrink-0 text-sky-200" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-sky-100">In the merge queue · {queue.position} of {queue.total}</p>
          <p className="text-[12px] text-zinc-300">{queue.line} V19 merges it as the person who added it, once it passes with {target} and everything ahead.</p>
        </div>
        {canMerge && <button type="button" disabled={state.kind === "busy"} onClick={() => void changeQueue("DELETE")} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">{state.kind === "busy" ? "Taking out…" : "Take out of the queue"}</button>}
      </div>
      {state.kind === "error" && <p role="alert" className="text-xs text-amber-200">{state.text}</p>}
    </div>
  );
  if (autoMerge) return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-400/30 bg-emerald-400/[0.06] p-3">
        <Clock aria-hidden className="h-4 w-4 shrink-0 text-emerald-200" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-emerald-100">Merge when ready · on</p>
          <p className="text-[12px] text-zinc-300">{autoMerge.line}</p>
          <p className="text-[12px] text-zinc-500">Switched on by {autoMerge.byName} for <code className="font-mono">{headSha.slice(0, 7)}</code> ({autoMerge.viaQueue ? "through the merge queue" : autoMerge.style}). A new push switches it off; otherwise it stays on {autoMerge.daysLeft} more day{autoMerge.daysLeft === 1 ? "" : "s"}.</p>
        </div>
        {canMerge && <button type="button" disabled={state.kind === "busy"} onClick={() => void changeAutoMerge("DELETE")} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">{state.kind === "busy" ? "Switching off…" : "Switch off"}</button>}
      </div>
      {state.kind === "error" && <p role="alert" className="text-xs text-amber-200">{state.text}</p>}
    </div>
  );
  if (!canMerge) return <p className="text-xs text-zinc-400">Your role can view and review but not merge. Owners, admins and operators can merge.</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex overflow-hidden rounded-lg border border-white/12" role="group" aria-label="How to merge">
          {allowedStyles.map((option) => (
            <button key={option} type="button" aria-pressed={style === option} onClick={() => { setStyle(option); setConfirming(false); }} className={`px-2.5 py-1 text-xs ${style === option ? "bg-white/10 text-zinc-100" : "text-zinc-400 hover:text-white"}`}>{option === "merge" ? "Merge commit" : option === "squash" ? "Squash" : "Rebase"}</button>
          ))}
        </div>
        <label className="inline-flex items-center gap-1.5 text-xs text-zinc-400"><input type="checkbox" checked={deleteBranch} onChange={(event) => setDeleteBranch(event.target.checked)} />Delete <code className="font-mono text-zinc-300">{headRef}</code> after merging</label>
      </div>
      {!confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!ready || state.kind === "busy"} title={!ready ? blockedText : undefined} onClick={() => setConfirming(true)} className="cockpit-btn cockpit-btn-primary gap-2 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-zinc-500">
            <GitMerge aria-hidden className="h-4 w-4" />{label}
          </button>
          {queueOffered && (
            <button type="button" disabled={!(queueReady ?? ready) || state.kind === "busy"} title={(queueReady ?? ready) ? `V19 tests it together with ${target} and the pull requests ahead of it, then merges it in order` : blockedText} onClick={() => void changeQueue("POST")} className="cockpit-btn gap-2 disabled:cursor-not-allowed disabled:opacity-50">
              <ListOrdered aria-hidden className="h-4 w-4" />{state.kind === "busy" ? "Adding…" : "Add to merge queue"}
            </button>
          )}
          {!ready && (
            <button type="button" disabled={state.kind === "busy"} title={`V19 merges commit ${headSha.slice(0, 7)} as you once the merge check passes on it`} onClick={() => void changeAutoMerge("POST")} className="cockpit-btn gap-2 disabled:cursor-not-allowed disabled:opacity-50">
              <Clock aria-hidden className="h-4 w-4" />{state.kind === "busy" ? "Switching on…" : "Merge when ready"}
            </button>
          )}
          {!ready && queueOffered && <label className="inline-flex items-center gap-1.5 text-xs text-zinc-400"><input type="checkbox" checked={viaQueue} onChange={(event) => setViaQueue(event.target.checked)} />through the merge queue</label>}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/[0.06] p-2.5">
          <span className="text-xs text-emerald-100">V19 checks again, then merges commit <code className="font-mono">{headSha.slice(0, 7)}</code> exactly. Recorded with your name.</span>
          <button type="button" disabled={state.kind === "busy"} onClick={() => void merge()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">{state.kind === "busy" ? "Merging…" : `Confirm ${label.toLowerCase()}`}</button>
          <button type="button" onClick={() => setConfirming(false)} className="cockpit-btn cockpit-btn-sm">Cancel</button>
        </div>
      )}
      {!ready && <p className="text-xs text-zinc-400">{blockedText}</p>}
      {state.kind === "error" && <p role="alert" className="text-xs text-amber-200">{state.text}</p>}
    </div>
  );
}

const UPDATE_ERROR: Record<string, string> = {
  head_changed: "Someone pushed after this page loaded. Reload to see the new commits.",
  already_up_to_date: "It's already up to date. Reload to see the latest state.",
  needs_signed_update: "The target branch requires signed commits and the server wouldn't sign the update. Bring the branch up to date on your machine and push signed commits.",
  has_conflicts: "Bringing it up to date conflicts with the target branch. Merge the target into the branch on your machine and resolve the conflicts.",
  pull_request_closed: "This pull request is already closed.",
  forgejo_write_denied: "V19's token can't push to this branch. Give it write access to the repository.",
  forbidden_role: "Your role can't update branches. Ask an owner, admin or operator.",
  forgejo_auth_failed: "The server rejected V19's token.",
};

/**
 * GitHub's Update branch: brings the pull request's branch up to date with its target
 * (a merge, or a rebase where the repository keeps linear history). The new commit needs
 * fresh approvals, so the button says so before it runs.
 */
export function UpdateBranchButton({ repository, number, headSha, baseRef, behind, style }: { repository: string; number: number; headSha: string; baseRef: string; behind: number; style: "merge" | "rebase" }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string }>({ kind: "idle" });
  async function update() {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/update-branch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, number, headSha }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) { setState({ kind: "idle" }); setConfirming(false); router.refresh(); return; }
    setState({ kind: "error", text: UPDATE_ERROR[body?.error] ?? "The update didn't go through. Try again shortly." });
    setConfirming(false);
  }
  const how = style === "rebase" ? `rebases this branch onto ${baseRef} (the repository keeps linear history, so its commits are rewritten)` : `merges ${baseRef} into this branch`;
  return (
    <div className="space-y-1.5">
      {!confirming ? (
        <button type="button" disabled={state.kind === "busy"} onClick={() => setConfirming(true)} className="cockpit-btn cockpit-btn-sm gap-1.5 disabled:opacity-50">
          <GitBranch aria-hidden className="h-3.5 w-3.5" />Update branch
        </button>
      ) : (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-sky-400/30 bg-sky-400/[0.06] p-2.5">
          <span className="text-xs text-sky-100">The server {how}, bringing in {behind} commit{behind === 1 ? "" : "s"}. Approvals on <code className="font-mono">{headSha.slice(0, 7)}</code> won&rsquo;t count for the new commit.</span>
          <button type="button" disabled={state.kind === "busy"} onClick={() => void update()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">{state.kind === "busy" ? "Updating…" : "Update branch"}</button>
          <button type="button" onClick={() => setConfirming(false)} className="cockpit-btn cockpit-btn-sm">Cancel</button>
        </div>
      )}
      {state.kind === "error" && <p role="alert" className="text-xs text-amber-200">{state.text}</p>}
    </div>
  );
}

export function AskApprovalButton({ repository, number }: { repository: string; number: number }) {
  const router = useRouter();
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string }>({ kind: "idle" });
  const errors: Record<string, string> = {
    no_rule_applies: "No V19 deploy rule covers this target branch, so there's nothing to approve.",
    pull_request_closed: "This pull request is already closed.",
    repository_not_registered: "Register this repository in V19 first.",
  };
  async function ask() {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-connection/merge-approvals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, number }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) { setState({ kind: "idle" }); router.refresh(); return; }
    setState({ kind: "error", text: errors[body?.error] ?? "Couldn't ask for approval. Try again shortly." });
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" disabled={state.kind === "busy"} onClick={() => void ask()} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">{state.kind === "busy" ? "Asking…" : "Ask for approval in V19"}</button>
      {state.kind === "error" && <span role="alert" className="text-xs text-amber-200">{state.text}</span>}
    </span>
  );
}

export function AiSummaryPanel({ repository, number, fallback }: { repository: string; number: number; fallback: string }) {
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "done"; text: string; aiUsed: boolean; model: string | null; partial: boolean } | { kind: "error" }>({ kind: "idle" });
  async function run() {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/summary", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, number }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) setState({ kind: "done", text: body.data.text, aiUsed: body.data.aiUsed, model: body.data.model, partial: body.data.partial });
    else setState({ kind: "error" });
  }
  return (
    <div>
      {state.kind === "done" ? (
        <div className="space-y-2">
          <SummaryText text={state.text} />
          <p className="text-[12px] text-zinc-500">{state.aiUsed ? `Written by AI${state.model ? ` (${state.model})` : ""} from the diff and V19's risk check. Check it against the files before relying on it.` : "AI isn't available right now, so this summary comes from V19's risk check alone."}{state.partial ? " The diff was too long to read in full." : ""}</p>
        </div>
      ) : (
        <div className="space-y-3">
          <SummaryText text={fallback} />
          <button type="button" disabled={state.kind === "busy"} onClick={() => void run()} className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/30 bg-violet-400/10 px-3 py-1 text-xs text-violet-100 hover:bg-violet-400/20 disabled:opacity-50">
            <Sparkles aria-hidden className="h-3.5 w-3.5" />{state.kind === "busy" ? "Reading the diff…" : "Write an AI review summary"}
          </button>
          {state.kind === "error" && <p role="alert" className="text-xs text-amber-200">Couldn&apos;t write a summary right now. The risk check above still applies.</p>}
        </div>
      )}
    </div>
  );
}

function SummaryText({ text }: { text: string }) {
  const sections = text.split(/\n{2,}/);
  return (
    <div className="space-y-2 text-[13px] leading-6 text-zinc-300">
      {sections.map((section, index) => {
        const [first, ...rest] = section.split("\n");
        const isHeading = rest.length > 0 && !first.startsWith("- ");
        const bullets = (isHeading ? rest : section.split("\n")).filter(Boolean);
        return (
          <div key={index}>
            {isHeading && <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{first.replace(/^#+\s*/, "").replace(/:$/, "")}</p>}
            <ul className="mt-1 space-y-0.5">{bullets.map((bullet, b) => <li key={b} className="flex gap-2"><span aria-hidden className="text-zinc-600">•</span><span>{bullet.replace(/^[-*]\s+/, "")}</span></li>)}</ul>
          </div>
        );
      })}
    </div>
  );
}

export function CommentForm({ repository, number }: { repository: string; number: number }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string }>({ kind: "idle" });
  async function send() {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/comment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, number, body: text }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) { setText(""); setState({ kind: "idle" }); router.refresh(); return; }
    setState({ kind: "error", text: body?.error === "forgejo_write_denied" ? "V19's token can't comment here. Give it write access." : "The comment wasn't posted. Try again." });
  }
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
      <label htmlFor={`comment-${number}`} className="text-xs font-medium text-zinc-300">Add a comment</label>
      <textarea id={`comment-${number}`} value={text} onChange={(event) => setText(event.target.value)} rows={4} maxLength={20000} placeholder="Leave a comment. Markdown works." className="mt-2 w-full resize-y rounded-lg border border-white/10 bg-black/30 p-2 text-[13px] text-zinc-100 placeholder:text-zinc-600" />
      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2"><SavedReplies text={text} onInsert={(body) => setText((current) => (current.trim() ? `${current}\n\n${body}` : body))} /><p className="text-[12px] text-zinc-500">Posted by V19 with your name at the top, and recorded in the audit trail.</p></div>
        <button type="button" disabled={state.kind === "busy" || text.trim().length === 0} onClick={() => void send()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">{state.kind === "busy" ? "Posting…" : "Comment"}</button>
      </div>
      {state.kind === "error" && <p role="alert" className="mt-2 text-xs text-amber-200">{state.text}</p>}
    </div>
  );
}

export interface LineCommentTarget { repository: string; number: number; headSha: string }

const LINE_COMMENT_ERROR: Record<string, string> = {
  range_invalid: "Those lines aren't all in the file. Pick a start line in the file, at most 100 lines up.",
  head_changed: "Someone pushed after this page loaded, so line numbers may have moved. Reload and comment again.",
  pull_request_closed: "This pull request is closed.",
  forgejo_write_denied: "V19's token can't comment here. Give it write access.",
};

/**
 * One diff line. With a target, hovering shows a "+" that opens a comment
 * box right under the line, like a code review on GitHub.
 */
const DiffLinesContext = createContext<Record<number, string> | null>(null);

/** New-side text of the lines one file's diff shows, sent once for every row's range comments. */
export function DiffLinesProvider({ lines, children }: { lines: Record<number, string>; children: ReactNode }) {
  return <DiffLinesContext.Provider value={lines}>{children}</DiffLinesContext.Provider>;
}

export function CommentableRow({ target, path, side, line, lineText = null, oldNumber, newNumber, className, children }: {
  target: LineCommentTarget | null;
  path: string;
  side: "new" | "old";
  line: number | null;
  /** The line's text, so a reviewer can suggest a change to it (new side only). */
  lineText?: string | null;
  oldNumber: number | null;
  newNumber: number | null;
  className: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const canComment = target !== null && line !== null;
  const label = `${side === "old" ? "old" : "new"} line ${line ?? ""} of ${path}`;
  return (
    <>
      <tr className={`group/line ${className}`}>
        <td className="relative w-10 select-none px-2 text-right align-top text-zinc-600">
          {canComment && <AddCommentButton label={label} onClick={() => setOpen(true)} />}
          {oldNumber ?? ""}
        </td>
        <td className="w-10 select-none px-2 text-right align-top text-zinc-600">{newNumber ?? ""}</td>
        {children}
      </tr>
      {open && target && line !== null && <LineCommentBox target={target} path={path} side={side} line={line} lineText={lineText} colSpan={3} onClose={() => setOpen(false)} />}
    </>
  );
}

function AddCommentButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={`Comment on ${label}`} title="Comment on this line" className="absolute left-0.5 top-0.5 hidden h-4 w-4 items-center justify-center rounded bg-sky-500 text-white focus:flex group-hover/line:flex">
      <Plus aria-hidden className="h-3 w-3" />
    </button>
  );
}

/** One half of a side-by-side diff row: line number (with the comment button) and the line itself. */
export interface SplitHalf { line: number | null; text: string | null; className: string; content: ReactNode }

/**
 * A side-by-side diff row: the old line on the left, the new line on the right,
 * each with its own comment button. The comment form opens under the row.
 */
export function SplitDiffRow({ target, path, left, right }: { target: LineCommentTarget | null; path: string; left: SplitHalf | null; right: SplitHalf | null }) {
  const [open, setOpen] = useState<"old" | "new" | null>(null);
  const half = (side: "old" | "new", value: SplitHalf | null) => {
    if (!value) return [<td key={`${side}n`} className="w-10 select-none bg-white/[0.02]" />, <td key={`${side}t`} className={`bg-white/[0.02] ${side === "old" ? "border-r border-white/[0.06]" : ""}`} />];
    const label = `${side} line ${value.line ?? ""} of ${path}`;
    return [
      <td key={`${side}n`} className={`relative w-10 select-none px-2 text-right align-top text-zinc-600 ${value.className}`}>
        {target !== null && value.line !== null && <AddCommentButton label={label} onClick={() => setOpen(side)} />}
        {value.line ?? ""}
      </td>,
      <td key={`${side}t`} className={`whitespace-pre-wrap pr-3 align-top [overflow-wrap:anywhere] text-zinc-200 ${value.className} ${side === "old" ? "border-r border-white/[0.06]" : ""}`}>{value.content}</td>,
    ];
  };
  const chosen = open === "old" ? left : open === "new" ? right : null;
  return (
    <>
      <tr className="group/line">{half("old", left)}{half("new", right)}</tr>
      {open && chosen && target && chosen.line !== null && <LineCommentBox target={target} path={path} side={open} line={chosen.line} lineText={chosen.text} colSpan={4} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The form for a comment (or suggested change) on one line or a range ending at it. */
function LineCommentBox({ target, path, side, line, lineText, colSpan, onClose }: { target: LineCommentTarget; path: string; side: "new" | "old"; line: number; lineText: string | null; colSpan: number; onClose: () => void }) {
  const router = useRouter();
  const shownLines = useContext(DiffLinesContext);
  const textAt = (n: number) => shownLines?.[n] ?? null;
  const [text, setText] = useState("");
  const [start, setStart] = useState<number | null>(null);
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string }>({ kind: "idle" });
  const canRange = side === "new" && line > 1;
  const first = canRange && start !== null && start >= Math.max(1, line - MAX_RANGE_LINES + 1) && start < line ? start : line;
  // The lines a suggestion would replace; null when the diff doesn't show all of them.
  const rangeText = (() => {
    if (lineText === null) return null;
    if (first === line) return [lineText];
    const lines: string[] = [];
    for (let n = first; n < line; n += 1) {
      const value = textAt(n);
      if (value === null) return null;
      lines.push(value);
    }
    return [...lines, lineText];
  })();
  async function send() {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/line-comment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...target, path, side, line, ...(first !== line ? { startLine: first } : {}), body: text }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) { setText(""); setStart(null); setState({ kind: "idle" }); onClose(); router.refresh(); return; }
    setState({ kind: "error", text: LINE_COMMENT_ERROR[body?.error] ?? "The comment wasn't posted. Try again." });
  }
  const label = `${side === "old" ? "old" : "new"} line ${line} of ${path}`;
  const formLabel = first !== line ? `Comment on lines ${first}–${line} of ${path}` : `Comment on ${label}`;
  return (
    <tr>
      <td colSpan={colSpan} className="border-y border-white/10 bg-black/30 px-3 py-3 font-sans">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor={`lc-${path}-${side}-${line}`} className="text-xs text-zinc-400">{formLabel}</label>
          {canRange && (
            <label className="flex items-center gap-1.5 text-[12px] text-zinc-500">
              From line
              <input type="number" min={Math.max(1, line - MAX_RANGE_LINES + 1)} max={line} value={first} onChange={(event) => setStart(Number(event.target.value) || null)} className="w-16 rounded-md border border-white/10 bg-black/40 px-1.5 py-0.5 font-mono text-[12px] text-zinc-100" />
              <span>to {line}</span>
            </label>
          )}
        </div>
        <textarea id={`lc-${path}-${side}-${line}`} autoFocus value={text} onChange={(event) => setText(event.target.value)} rows={3} maxLength={20000} placeholder="Leave a comment. Markdown works." className="mt-1.5 w-full max-w-3xl resize-y rounded-lg border border-white/10 bg-black/40 p-2 text-[13px] text-zinc-100 placeholder:text-zinc-600" onKeyDown={(event) => { if (event.key === "Escape") onClose(); if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && text.trim()) void send(); }} />
        <div className="mt-2 flex items-center gap-2">
          <button type="button" disabled={state.kind === "busy" || text.trim().length === 0} onClick={() => void send()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">{state.kind === "busy" ? "Posting…" : "Comment"}</button>
          <button type="button" onClick={() => { setState({ kind: "idle" }); onClose(); }} className="cockpit-btn cockpit-btn-sm">Cancel</button>
          <SavedReplies text={text} onInsert={(body) => setText((current) => (current.trim() ? `${current}\n\n${body}` : body))} />
          {side === "new" && lineText !== null && !text.includes("suggestion\n") && (
            <button type="button" disabled={rangeText === null} onClick={() => { if (rangeText) setText((current) => `${current.trim() ? `${current.trimEnd()}\n\n` : ""}${suggestionTemplate(rangeText.join("\n"))}`); }} className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 px-2.5 py-1 text-xs text-emerald-100 hover:bg-emerald-400/10 disabled:opacity-50" title={rangeText === null ? "Some of these lines aren't in the diff, so they can't be suggested here." : "Propose new text for these lines. The author can apply it in one click."}>
              <FilePen aria-hidden className="h-3.5 w-3.5" />Suggest a change
            </button>
          )}
          <span className="text-[12px] text-zinc-500">Posted by V19 with your name, on commit {target.headSha.slice(0, 7)}.</span>
        </div>
        {state.kind === "error" && <p role="alert" className="mt-2 text-xs text-amber-200">{state.text}</p>}
      </td>
    </tr>
  );
}

const OPEN_ERROR: Record<string, string> = {
  already_open: "A pull request for these branches is already open.",
  nothing_to_compare: "This branch has no commits that aren't already on the target branch.",
  forgejo_write_denied: "V19's token can't open pull requests here. Give it write access.",
  forgejo_conflict: "The server refused: the branches may have changed. Reload and try again.",
};

/** The "Open pull request" form on the compare page. Shows live whether the change-ticket rule will pass. */
export function OpenPullForm({ repository, base, head, defaultTitle, needsTicket, pullHrefPrefix }: { repository: string; base: string; head: string; defaultTitle: string; needsTicket: boolean; pullHrefPrefix: string }) {
  const router = useRouter();
  const [title, setTitle] = useState(defaultTitle);
  const [body, setBody] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string; number?: number }>({ kind: "idle" });
  const ticket = hasChangeTicket(title, body, []);
  async function open() {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, base, head, title: title.trim(), body }) }).catch(() => null);
    const data = response ? await response.json().catch(() => null) : null;
    if (response?.ok && data?.ok && typeof data.data?.number === "number") { router.push(`${pullHrefPrefix}${data.data.number}`); return; }
    setState({ kind: "error", text: OPEN_ERROR[data?.error] ?? "The pull request wasn't opened. Try again.", ...(typeof data?.number === "number" ? { number: data.number } : {}) });
  }
  return (
    <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <div>
        <label htmlFor="open-title" className="text-xs font-medium text-zinc-300">Title</label>
        <input id="open-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={255} className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-[14px] text-zinc-100" />
      </div>
      <div>
        <label htmlFor="open-body" className="text-xs font-medium text-zinc-300">Description</label>
        <textarea id="open-body" value={body} onChange={(event) => setBody(event.target.value)} rows={7} maxLength={60000} placeholder="What changes, why, and how you tested it. Markdown works." className="mt-1.5 w-full resize-y rounded-lg border border-white/10 bg-black/30 p-2.5 text-[13px] text-zinc-100 placeholder:text-zinc-600" />
      </div>
      {needsTicket && (
        <p className={`text-[12px] ${ticket ? "text-emerald-300" : "text-amber-200"}`}>
          {ticket ? "Change ticket found. The change-ticket rule will pass." : `${base} needs a change ticket (CHG, INC or REQ number) in the title or description before it can merge. You can add it later too.`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={state.kind === "busy" || title.trim().length === 0} onClick={() => void open()} className="cockpit-btn cockpit-btn-primary gap-1.5 disabled:opacity-50">
          <GitPullRequest aria-hidden className="h-4 w-4" />{state.kind === "busy" ? "Opening…" : "Open pull request"}
        </button>
        <span className="text-[12px] text-zinc-500">Opened by V19 with your name in the description, and recorded in the audit trail.</span>
      </div>
      {state.kind === "error" && <p role="alert" className="text-xs text-amber-200">{state.text}{state.number ? <> <a href={`${pullHrefPrefix}${state.number}`} className="underline">Open #{state.number}</a></> : null}</p>}
    </div>
  );
}

/** Owners and admins: allow one flagged credential on this pull request, with a reason (audited). */
export function AllowSecretButton({ repository, number, fingerprint }: { repository: string; number: number; fingerprint: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string }>({ kind: "idle" });
  const errors: Record<string, string> = {
    reason_too_short: "Write at least 10 characters on why this is safe to merge.",
    reason_too_long: "Keep the reason under 300 characters.",
    finding_not_found: "This pull request no longer adds that credential.",
    already_allowed: "Someone already allowed it.",
    pull_request_closed: "This pull request is already closed.",
    owner_or_admin_required: "Only owners and admins can allow a credential.",
  };
  async function allow() {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/secret-allow", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, number, fingerprint, reason }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) { setState({ kind: "idle" }); setOpen(false); router.refresh(); return; }
    setState({ kind: "error", text: errors[body?.error] ?? "V19 couldn't record that. Try again shortly." });
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="cockpit-btn cockpit-btn-sm">Allow it…</button>;
  return (
    <span className="mt-2 flex flex-col gap-2">
      <label className="text-[12px] text-zinc-300">
        Why is it safe to merge? (a test value, a key already revoked)
        <input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[13px] text-zinc-100" />
      </label>
      <span className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={state.kind === "busy"} onClick={() => void allow()} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">{state.kind === "busy" ? "Recording…" : "Allow on this pull request"}</button>
        <button type="button" onClick={() => setOpen(false)} className="text-[12px] text-zinc-400 hover:text-white">Cancel</button>
        {state.kind === "error" && <span role="alert" className="text-xs text-amber-200">{state.text}</span>}
      </span>
    </span>
  );
}

/**
 * Ask for an exception from named V19 Code merge rules for this head commit, with a reason.
 * Someone else approves it in the approvals queue (lib/integrations/forgejo/mergeExceptions.ts).
 */
export function AskExceptionForm({ repository, number, headSha, rules }: { repository: string; number: number; headSha: string; rules: ReadonlyArray<{ rule: string; label: string }> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>(() => rules.map((item) => item.rule));
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string } | { kind: "done"; text: string }>({ kind: "idle" });
  if (rules.length === 0) return null;
  async function ask() {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/exception", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, number, headSha, rules: chosen, reason }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) {
      const environments = (body.data.requests as Array<{ environment: string }>).map((item) => item.environment);
      setState({ kind: "done", text: `Asked. Someone who may approve ${environments.join(", ")} and wrote none of this change decides in the approvals queue.` });
      setOpen(false);
      router.refresh();
      return;
    }
    const detail = Array.isArray(body?.detail) && body.detail.length > 0 ? ` (${(body.detail as string[]).join(", ")})` : "";
    setState({ kind: "error", text: `${EXCEPTION_ERROR_TEXT[body?.error] ?? "Couldn't ask for an exception. Try again shortly."}${detail}` });
  }
  const trimmed = reason.trim().length;
  return (
    <div className="mt-3 text-[12px]">
      {!open ? (
        <button type="button" onClick={() => { setOpen(true); setState({ kind: "idle" }); }} className="cockpit-btn cockpit-btn-sm">Ask for an exception…</button>
      ) : (
        <fieldset className="space-y-2 rounded-lg border border-white/10 p-3">
          <legend className="px-1 text-zinc-300">Merge this commit without:</legend>
          {rules.map((item) => (
            <label key={item.rule} className="flex items-center gap-2 text-zinc-200">
              <input type="checkbox" checked={chosen.includes(item.rule)} onChange={(event) => setChosen((list) => event.target.checked ? [...list, item.rule] : list.filter((rule) => rule !== item.rule))} />
              {item.label}
            </label>
          ))}
          <label className="block text-zinc-300">
            Why (approvers read it; it stays in the change record)
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={3} className="mt-1 w-full rounded-md border border-white/10 bg-black/30 p-2 text-[13px] text-zinc-100" />
          </label>
          <p className="text-zinc-500">For this commit only, for 24 hours. Review, approvals, tests, change tickets, code owners and credential checks still apply.</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={state.kind === "busy" || chosen.length === 0 || trimmed < 20} onClick={() => void ask()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">{state.kind === "busy" ? "Asking…" : "Ask for the exception"}</button>
            <button type="button" onClick={() => setOpen(false)} className="cockpit-btn cockpit-btn-sm">Cancel</button>
            {trimmed > 0 && trimmed < 20 && <span className="text-zinc-500">{20 - trimmed} more characters</span>}
          </div>
        </fieldset>
      )}
      {state.kind === "error" && <p role="alert" className="mt-2 text-amber-200">{state.text}</p>}
      {state.kind === "done" && <p role="status" className="mt-2 text-emerald-300">{state.text}</p>}
    </div>
  );
}
