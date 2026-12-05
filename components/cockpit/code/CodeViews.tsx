import Link from "next/link";
import { CheckCheck, File, Folder, FileSymlink, FilePen, MessageSquare, Package, ShieldAlert, Users } from "lucide-react";
import type { CodeCommit, CodeTreeEntry } from "@/lib/integrations/forgejo/forgejoCodeClient";
import type { BlameLine } from "@/lib/integrations/forgejo/blame";
import { isOnCurrentLine, type LineThread } from "@/lib/integrations/forgejo/lineThreads";
import { parseRange, parseSuggestion } from "@/lib/integrations/forgejo/suggestions";
import type { DiffFile } from "@/lib/integrations/forgejo/unifiedDiff";
import { FLAG_LABEL, type PullRiskFlag } from "@/lib/integrations/forgejo/pullRisk";
import { familyOf, highlightLine, TOKEN_CLASS, type Token } from "./highlight";
import { formatBytes, relativeTime, shortSha } from "./codeFormat";
import { CodeMarkdown } from "./CodeMarkdown";
import { CommentableRow, DiffLinesProvider, SplitDiffRow, type LineCommentTarget, type SplitHalf } from "./CodeClientBits";
import { changedSpans, markSpan, splitRows } from "@/lib/integrations/forgejo/splitDiff";
import { ApplySuggestionButton, ThreadActions, type BatchSuggestion } from "./CodeReviewBits";
import { Pill } from "./CodeChrome";
import { ViewedCheckbox } from "./CodeReviewProgress";

/** Server-rendered file tree, file and diff views for V19 Code. */

function Tokens({ tokens, tone }: { tokens: Array<Token & { changed?: boolean }>; tone?: "add" | "del" }) {
  const mark = tone === "add" ? "rounded-sm bg-emerald-400/30" : "rounded-sm bg-rose-400/30";
  return <>{tokens.map((token, index) => token.changed ? <span key={index} className={`${mark} ${token.kind === "plain" ? "" : TOKEN_CLASS[token.kind]}`}>{token.text}</span> : token.kind === "plain" ? token.text : <span key={index} className={TOKEN_CLASS[token.kind]}>{token.text}</span>)}</>;
}

/** Folder listing. With `commitTitles`, each row also shows its last change and when, like GitHub. */
export function TreeTable({ entries, hrefFor, parentHref, commitTitles, now }: { entries: CodeTreeEntry[]; hrefFor: (entry: CodeTreeEntry) => string; parentHref?: string; commitTitles?: Record<string, string>; now?: Date }) {
  return (
    <div className="overflow-hidden rounded-xl border border-white/10">
      <ul className="divide-y divide-white/[0.06]">
        {parentHref && <li><Link href={parentHref} className="flex items-center gap-3 px-4 py-2 text-[13px] text-zinc-400 hover:bg-white/[0.03]"><Folder aria-hidden className="h-4 w-4 text-sky-300/70" />..</Link></li>}
        {entries.map((entry) => {
          const Icon = entry.kind === "dir" ? Folder : entry.kind === "symlink" ? FileSymlink : entry.kind === "submodule" ? Package : File;
          return (
            <li key={entry.path}>
              <Link href={hrefFor(entry)} className="flex items-center gap-3 px-4 py-2 text-[13px] hover:bg-white/[0.03]">
                <Icon aria-hidden className={`h-4 w-4 shrink-0 ${entry.kind === "dir" ? "text-sky-300/80" : "text-zinc-500"}`} />
                <span className={`min-w-0 truncate text-zinc-200 ${commitTitles ? "w-1/3 shrink-0" : "flex-1"}`}>{entry.name}</span>
                {commitTitles && <span className="hidden min-w-0 flex-1 truncate text-[12px] text-zinc-500 md:block">{entry.lastCommitSha ? commitTitles[entry.lastCommitSha] ?? "" : ""}</span>}
                {entry.kind === "file" && <span className="shrink-0 text-[11px] text-zinc-500">{formatBytes(entry.size)}</span>}
                {commitTitles && <span className="hidden w-24 shrink-0 text-right text-[11px] text-zinc-500 sm:block">{relativeTime(entry.lastCommitAt ?? null, now)}</span>}
              </Link>
            </li>
          );
        })}
        {entries.length === 0 && <li className="px-4 py-6 text-center text-[13px] text-zinc-500">This folder is empty.</li>}
      </ul>
    </div>
  );
}

export function FileLines({ path, text, maxLines = 5000 }: { path: string; text: string; maxLines?: number }) {
  const family = familyOf(path);
  const lines = text.replace(/\n$/, "").split("\n");
  let inBlock = false;
  const shown = lines.slice(0, maxLines);
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse font-mono text-[12px] leading-5">
        <tbody>
          {shown.map((line, index) => {
            const result = highlightLine(line, family, inBlock);
            inBlock = result.inBlock;
            const n = index + 1;
            return (
              <tr key={n} id={`L${n}`} className="target:bg-white/[0.03] hover:bg-white/[0.02]">
                <td className="w-12 select-none whitespace-nowrap px-3 text-right align-top text-zinc-600"><a href={`#L${n}`} className="hover:text-zinc-300">{n}</a></td>
                <td className="whitespace-pre pr-4 text-zinc-200"><Tokens tokens={result.tokens} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {lines.length > maxLines && <p className="border-t border-white/10 px-4 py-2 text-xs text-zinc-500">Showing the first {maxLines.toLocaleString("en-US")} of {lines.length.toLocaleString("en-US")} lines.</p>}
    </div>
  );
}

/** Where each line's commit sits from oldest (0) to newest (1), for the age bar. */
export function blameAges(lines: ReadonlyArray<BlameLine<CodeCommit>>): Map<string, number> {
  const times = [...new Set(lines.map((row) => row.commit).filter((commit): commit is CodeCommit => Boolean(commit)).map((commit) => commit.sha))]
    .map((sha) => ({ sha, at: Date.parse(lines.find((row) => row.commit?.sha === sha)?.commit?.date ?? "") || 0 }))
    .sort((a, b) => a.at - b.at);
  return new Map(times.map((row, index) => [row.sha, times.length === 1 ? 1 : index / (times.length - 1)]));
}

const AGE_CLASS = ["bg-amber-200/15", "bg-amber-300/30", "bg-amber-300/50", "bg-amber-300/70", "bg-amber-300"];

/** File lines grouped by the commit that last changed them, newest commits marked brightest. */
export function BlameLines({ path, lines, commitHref, maxLines = 5000 }: { path: string; lines: ReadonlyArray<BlameLine<CodeCommit>>; commitHref: (sha: string) => string; maxLines?: number }) {
  const family = familyOf(path);
  const ages = blameAges(lines);
  const shown = lines.slice(0, maxLines);
  let inBlock = false;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse font-mono text-[12px] leading-5">
        <tbody>
          {shown.map((row, index) => {
            const result = highlightLine(row.text, family, inBlock);
            inBlock = result.inBlock;
            const startsGroup = index === 0 || shown[index - 1].commit?.sha !== row.commit?.sha;
            const age = row.commit ? ages.get(row.commit.sha) ?? 0 : null;
            return (
              <tr key={row.line} id={`L${row.line}`} className={`target:bg-white/[0.03] hover:bg-white/[0.02] ${startsGroup && index > 0 ? "border-t border-white/[0.06]" : ""}`}>
                <td className="w-72 max-w-72 align-top font-sans text-[11px] leading-5">
                  {startsGroup && (row.commit ? (
                    <div className="flex min-w-0 items-center gap-2 px-3">
                      <span className="w-20 shrink-0 whitespace-nowrap text-zinc-500">{relativeTime(row.commit.date)}</span>
                      <a href={commitHref(row.commit.sha)} target="_blank" rel="noreferrer noopener" title={`${row.commit.title}\n${row.commit.authorName} · ${shortSha(row.commit.sha)}`} className="min-w-0 truncate text-zinc-300 hover:text-white hover:underline">{row.commit.title}</a>
                    </div>
                  ) : <span className="px-3 text-zinc-600">Older than the history read</span>)}
                </td>
                <td aria-hidden className="w-1 p-0"><span className={`block h-5 w-1 ${age === null ? "bg-zinc-700" : AGE_CLASS[Math.min(AGE_CLASS.length - 1, Math.floor(age * AGE_CLASS.length))]}`} /></td>
                <td className="w-12 select-none whitespace-nowrap px-3 text-right align-top text-zinc-600"><a href={`#L${row.line}`} className="hover:text-zinc-300">{row.line}</a></td>
                <td className="whitespace-pre pr-4 text-zinc-200"><Tokens tokens={result.tokens} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {lines.length > maxLines && <p className="border-t border-white/10 px-4 py-2 text-xs text-zinc-500">Showing the first {maxLines.toLocaleString("en-US")} of {lines.length.toLocaleString("en-US")} lines.</p>}
    </div>
  );
}

const STATUS_TONE: Record<DiffFile["status"], { label: string; tone: "emerald" | "rose" | "sky" | "zinc" }> = {
  added: { label: "Added", tone: "emerald" },
  deleted: { label: "Deleted", tone: "rose" },
  renamed: { label: "Renamed", tone: "sky" },
  modified: { label: "Modified", tone: "zinc" },
};

export function fileAnchor(path: string): string {
  let hash = 0;
  for (let i = 0; i < path.length; i += 1) hash = (hash * 31 + path.charCodeAt(i)) >>> 0;
  return `diff-${hash.toString(36)}`;
}

function ChangeBar({ additions, deletions }: { additions: number; deletions: number }) {
  const total = additions + deletions;
  const boxes = 5;
  const green = total === 0 ? 0 : Math.round((additions / total) * boxes);
  return (
    <span aria-hidden className="inline-flex gap-px">
      {Array.from({ length: boxes }, (_, i) => <span key={i} className={`h-2 w-2 rounded-[1px] ${total === 0 ? "bg-white/10" : i < green ? "bg-emerald-400" : "bg-rose-400"}`} />)}
    </span>
  );
}

const VIA_V19 = /^\*\*(.{1,120}?)\*\* \(via V19\):\n\n/;

/** Author and body of a comment, unwrapping the "**Name** (via V19):" header V19 adds when it posts for someone. */
export function commentAuthor(login: string, body: string, botLogin: string | null): { author: string; body: string; viaV19: boolean; range: { start: number; end: number } | null } {
  const via = botLogin && login.toLowerCase() === botLogin ? VIA_V19.exec(body) : null;
  // A comment on several lines carries a hidden note V19 added; show it as "Lines 3–5" instead.
  const parsed = parseRange(via ? body.slice(via[0].length) : body);
  const range = parsed.range ? { start: parsed.range.start, end: parsed.range.end } : null;
  return via ? { author: via[1], body: parsed.body, viaV19: true, range } : { author: login, body: parsed.body, viaV19: false, range };
}

/** The lines a comment is about, when the diff shows all of them. */
function rangeLines(range: { start: number; end: number } | null, textAt: ((line: number) => string | null) | null): string[] | null {
  if (!range || !textAt) return null;
  const lines: string[] = [];
  for (let line = range.start; line <= range.end; line += 1) {
    const text = textAt(line);
    if (text === null) return null;
    lines.push(text);
  }
  return lines;
}

/** A comment's text; a suggested change shows as a small diff of the line (or lines) it replaces. */
export function ReviewCommentBody({ body, lineText, range = null, replaced = null }: { body: string; lineText: string | null; range?: { start: number; end: number } | null; replaced?: string[] | null }) {
  const suggestion = parseSuggestion(body);
  const label = range ? <p className="mb-1 text-[11px] font-medium text-sky-200/80">Lines {range.start}–{range.end}</p> : null;
  if (!suggestion) return <>{label}<CodeMarkdown source={body} /></>;
  const before = range ? replaced : lineText !== null ? [lineText] : null;
  return (
    <div className="space-y-2">
      {label}
      {suggestion.before && <CodeMarkdown source={suggestion.before} />}
      <div className="overflow-hidden rounded-lg border border-emerald-400/25">
        <p className="flex items-center gap-1.5 border-b border-white/10 bg-emerald-400/[0.06] px-2.5 py-1 text-[11px] font-medium text-emerald-100"><FilePen aria-hidden className="h-3 w-3" />Suggested change</p>
        <pre className="overflow-x-auto font-mono text-[12px] leading-5">
          {before?.map((line, index) => <span key={`b${index}`} className="block bg-rose-400/[0.09] px-2.5 text-zinc-300"><span aria-hidden className="inline-block w-4 select-none text-rose-300">−</span>{line}</span>)}
          {range && !before && <span className="block px-2.5 italic text-zinc-500">Replaces lines {range.start}–{range.end}</span>}
          {suggestion.lines.length === 0 ? <span className="block px-2.5 italic text-zinc-500">(delete {range ? "these lines" : "this line"})</span> : suggestion.lines.map((line, index) => <span key={index} className="block bg-emerald-400/[0.09] px-2.5 text-zinc-100"><span aria-hidden className="inline-block w-4 select-none text-emerald-300">+</span>{line}</span>)}
        </pre>
      </div>
      {suggestion.after && <CodeMarkdown source={suggestion.after} />}
    </div>
  );
}

export interface ThreadContext {
  repository: string;
  number: number;
  headSha: string;
  headRef: string;
  /** False on a closed or merged pull request: the conversation is read-only. */
  open: boolean;
}

/**
 * One review conversation: its comments, suggested changes, and reply /
 * resolve actions. `outdated` means the line no longer reads what the
 * reviewers saw: replies and applying suggestions are off then.
 */
/**
 * Suggestions that can go into one commit together: from open, current
 * conversations on the new side, the latest suggestion in each, skipping
 * ones the line already says.
 */
export function batchableSuggestions(threads: readonly LineThread[], lineTextFor: (thread: LineThread) => string | null, headSha: string, botLogin: string | null): BatchSuggestion[] {
  const out: BatchSuggestion[] = [];
  for (const thread of threads) {
    if (thread.resolved || thread.side !== "new") continue;
    const current = lineTextFor(thread);
    if (!isOnCurrentLine(thread, current, headSha)) continue;
    for (const comment of [...thread.comments].reverse()) {
      const shown = commentAuthor(comment.login, comment.body, botLogin);
      const suggestion = parseSuggestion(shown.body);
      if (!suggestion) continue;
      if (shown.range || !(suggestion.lines.length === 1 && suggestion.lines[0] === current)) {
        out.push({ reviewId: comment.reviewId, commentId: comment.id, rootId: thread.rootId, path: thread.path, line: thread.line, ...(shown.range ? { startLine: shown.range.start } : {}), by: shown.author, preview: suggestion.lines.join(" ⏎ ").slice(0, 160) });
      }
      break;
    }
  }
  return out.slice(0, 20);
}

export function ThreadView({ thread, botLogin, lineText = null, outdated, context, textAt = null }: { thread: LineThread; botLogin: string | null; lineText?: string | null; outdated: boolean; context: ThreadContext | null; textAt?: ((line: number) => string | null) | null }) {
  const seen = thread.lineText ?? lineText;
  const body = (
    <div className="space-y-2">
      {thread.comments.map((comment) => {
        const shown = commentAuthor(comment.login, comment.body, botLogin);
        const suggestion = parseSuggestion(shown.body);
        const replaced = rangeLines(shown.range, textAt);
        const alreadyIn = suggestion !== null && (shown.range
          ? replaced !== null && suggestion.lines.join("\n") === replaced.join("\n")
          : lineText !== null && suggestion.lines.length === 1 && suggestion.lines[0] === lineText);
        const canApply = context?.open && !outdated && thread.side === "new" && suggestion !== null && !alreadyIn;
        return (
          <article key={comment.id} id={`line-comment-${comment.id}`} className="rounded-lg border border-white/10 bg-[#161616] px-3 py-2">
            <header className="flex flex-wrap items-center gap-2 text-[12px] text-zinc-400">
              <MessageSquare aria-hidden className="h-3.5 w-3.5 text-zinc-500" />
              <span className="font-medium text-zinc-200">{shown.author}</span>
              {shown.viaV19 && <Pill tone="sky">via V19</Pill>}
              <span>{relativeTime(comment.createdAt)}</span>
              {alreadyIn && <Pill tone="emerald">Already in the code</Pill>}
            </header>
            <div className="mt-1.5"><ReviewCommentBody body={shown.body} lineText={seen} range={shown.range} replaced={replaced} /></div>
            {canApply && context && <div className="mt-2"><ApplySuggestionButton repository={context.repository} number={context.number} headSha={context.headSha} headRef={context.headRef} reviewId={comment.reviewId} commentId={comment.id} rootId={thread.rootId} /></div>}
          </article>
        );
      })}
      {context?.open && (
        <ThreadActions repository={context.repository} number={context.number} headSha={context.headSha} path={thread.path} side={thread.side} line={thread.line} reviewId={thread.comments[0].reviewId} rootId={thread.rootId} resolved={thread.resolved} canReply={!outdated} />
      )}
    </div>
  );
  if (!thread.resolved) return body;
  return (
    <details className="group/resolved">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[12px] text-zinc-400 [&::-webkit-details-marker]:hidden">
        <CheckCheck aria-hidden className="h-3.5 w-3.5 text-emerald-300" />
        <span>Resolved{thread.resolvedBy ? ` by ${thread.resolvedBy}` : ""} · {thread.comments.length} {thread.comments.length === 1 ? "comment" : "comments"}</span>
        <span className="text-sky-200 group-open/resolved:hidden">Show</span>
        <span className="hidden text-sky-200 group-open/resolved:inline">Hide</span>
      </summary>
      <div className="mt-2">{body}</div>
    </details>
  );
}

function DiffThreadRow({ threads, botLogin, lineText, context, textAt, colSpan = 3 }: { threads: LineThread[]; botLogin: string | null; lineText: string | null; context: ThreadContext | null; textAt: (line: number) => string | null; colSpan?: number }) {
  return (
    <tr>
      <td colSpan={colSpan} className="border-y border-white/10 bg-white/[0.02] px-3 py-2 font-sans">
        <div className="max-w-3xl space-y-3">{threads.map((thread) => <ThreadView key={thread.rootId} thread={thread} botLogin={botLogin} lineText={lineText} outdated={false} context={context} textAt={textAt} />)}</div>
      </td>
    </tr>
  );
}

function OtherThreads({ threads, botLogin, context }: { threads: LineThread[]; botLogin: string | null; context: ThreadContext | null }) {
  if (threads.length === 0) return null;
  return (
    <div className="space-y-3 border-t border-white/10 px-4 py-3">
      <p className="text-[11px] uppercase tracking-wide text-zinc-500">Outdated conversations: these lines have changed since</p>
      {threads.map((thread) => (
        <div key={thread.rootId} className="max-w-3xl">
          <p className="mb-1.5 text-[12px] text-zinc-500">On {thread.side === "old" ? "old " : ""}line {thread.line}{thread.commitId ? ` of commit ${thread.commitId.slice(0, 7)}` : ""} (outdated)</p>
          <ThreadView thread={thread} botLogin={botLogin} outdated context={context} />
        </div>
      ))}
    </div>
  );
}

export function DiffFileCard({ file, owners, flags, waitingForOwner, viewHref, threads = [], target = null, context = null, botLogin = null, viewed = null, layout = "unified" }: { layout?: "unified" | "split"; file: DiffFile; owners: string[]; flags: PullRiskFlag[]; waitingForOwner: boolean; viewHref?: string; threads?: LineThread[]; target?: LineCommentTarget | null; context?: ThreadContext | null; botLogin?: string | null; viewed?: { storageKey: string; digest: string } | null }) {
  // Conversations whose line still reads the same sit under it; the rest are listed below the diff.
  const shownSha = context?.headSha ?? null;
  const placed = new Set<number>();
  const threadAt = (side: "new" | "old", line: number | null, text: string | null) => {
    if (line === null || shownSha === null) return [];
    const found = threads.filter((thread) => thread.side === side && thread.line === line && !placed.has(thread.rootId) && isOnCurrentLine(thread, text, shownSha));
    for (const thread of found) placed.add(thread.rootId);
    return found;
  };
  const family = familyOf(file.path);
  const status = STATUS_TONE[file.status];
  const big = file.additions + file.deletions > 400;
  let oldBlock = false;
  let newBlock = false;
  // New-side line text shown in this diff, for comments and suggestions on a range of lines.
  const newText = new Map<number, string>();
  for (const hunk of file.hunks) for (const line of hunk.lines) if ((line.kind === "add" || line.kind === "context") && line.newNumber) newText.set(line.newNumber, line.text);
  const textAt = (line: number) => newText.get(line) ?? null;
  return (
    <details id={fileAnchor(file.path)} open={!big && file.status !== "deleted"} className="group scroll-mt-20 overflow-hidden rounded-xl border border-white/10 bg-[#121212]">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 border-b border-white/10 bg-white/[0.03] px-3 py-2 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="text-zinc-500 transition group-open:rotate-90">›</span>
        <span className="font-mono text-[12px] text-zinc-100">{file.previousPath ? <><span className="text-zinc-500">{file.previousPath} → </span>{file.path}</> : file.path}</span>
        <Pill tone={status.tone}>{status.label}</Pill>
        <span className="text-[11px] text-emerald-300">+{file.additions}</span>
        <span className="text-[11px] text-rose-300">−{file.deletions}</span>
        <ChangeBar additions={file.additions} deletions={file.deletions} />
        {flags.map((flag) => <Pill key={flag} tone={flag === "possible_secret" ? "rose" : "amber"}><ShieldAlert aria-hidden className="h-3 w-3" />{FLAG_LABEL[flag]}</Pill>)}
        {owners.length > 0 && <Pill tone={waitingForOwner ? "amber" : "violet"}><Users aria-hidden className="h-3 w-3" />{waitingForOwner ? "Waiting for " : "Owned by "}{owners.slice(0, 3).map((owner) => `@${owner}`).join(", ")}{owners.length > 3 ? ` +${owners.length - 3}` : ""}</Pill>}
        <span className="ml-auto flex items-center gap-3">
          {viewHref && <Link href={viewHref} className="text-[11px] text-zinc-400 hover:text-white">View file</Link>}
          {viewed && <ViewedCheckbox storageKey={viewed.storageKey} path={file.path} digest={viewed.digest} />}
        </span>
      </summary>
      {file.binary ? <p className="px-4 py-4 text-xs text-zinc-500">Binary file. Not shown.</p> : file.hunks.length === 0 ? <p className="px-4 py-4 text-xs text-zinc-500">No line changes (mode or rename only).</p> : (
        <div className="overflow-x-auto">
          <table className={`w-full border-collapse font-mono text-[12px] leading-5 ${layout === "split" ? "table-fixed" : ""}`}>
            {layout === "split" && <colgroup><col className="w-12" /><col /><col className="w-12" /><col /></colgroup>}
            <tbody>
              <DiffLinesProvider lines={Object.fromEntries(newText)}>
              {file.hunks.map((hunk, h) => {
                // Highlight in file order (block comments carry across lines), then lay out.
                const tokens = hunk.lines.map((line) => {
                  const forOld = line.kind === "del";
                  const result = highlightLine(line.text, family, forOld ? oldBlock : newBlock);
                  if (line.kind === "del") oldBlock = result.inBlock;
                  else if (line.kind === "add") newBlock = result.inBlock;
                  else if (line.kind === "context") { oldBlock = result.inBlock; newBlock = result.inBlock; }
                  return result.tokens;
                });
                const spans = changedSpans(hunk.lines);
                const content = (l: number) => {
                  const line = hunk.lines[l];
                  return line.kind === "meta" ? line.text : <Tokens tokens={markSpan(tokens[l], spans.get(l))} tone={line.kind === "add" ? "add" : "del"} />;
                };
                const header = <tr key={`h${h}`} className="bg-sky-400/[0.06]"><td colSpan={layout === "split" ? 4 : 3} className="px-3 py-1 text-[11px] text-sky-200/80">{hunk.header}</td></tr>;
                if (layout === "split") {
                  return [header, ...splitRows(hunk.lines).map((row, r) => {
                    if (row.kind === "meta") return <tr key={`${h}-${r}`}><td colSpan={4} className="px-3 italic text-zinc-500">{hunk.lines[row.index].text}</td></tr>;
                    const half = (index: number | null, side: "old" | "new"): SplitHalf | null => {
                      if (index === null) return null;
                      const line = hunk.lines[index];
                      const bg = line.kind === "add" ? "bg-emerald-400/[0.09]" : line.kind === "del" ? "bg-rose-400/[0.09]" : "";
                      return { line: side === "old" ? line.oldNumber ?? null : line.newNumber ?? null, text: line.text, className: bg, content: content(index) };
                    };
                    const left = half(row.left, "old");
                    const right = half(row.right, "new");
                    const leftKind = row.left === null ? null : hunk.lines[row.left].kind;
                    // Conversations sit under the row of their line: new side first, then old (removed) lines.
                    const newThreads = threadAt("new", right?.line ?? null, right?.text ?? null);
                    const oldThreads = leftKind === "del" ? threadAt("old", left?.line ?? null, left?.text ?? null) : [];
                    return [
                      <SplitDiffRow key={`${h}-${r}`} target={target} path={file.path} left={left} right={right} />,
                      newThreads.length > 0 ? <DiffThreadRow key={`${h}-${r}-n`} threads={newThreads} botLogin={botLogin} lineText={right?.text ?? null} context={context} textAt={textAt} colSpan={4} /> : null,
                      oldThreads.length > 0 ? <DiffThreadRow key={`${h}-${r}-o`} threads={oldThreads} botLogin={botLogin} lineText={left?.text ?? null} context={context} textAt={textAt} colSpan={4} /> : null,
                    ];
                  })];
                }
                return [header, ...hunk.lines.map((line, l) => {
                  const bg = line.kind === "add" ? "bg-emerald-400/[0.09]" : line.kind === "del" ? "bg-rose-400/[0.09]" : "";
                  const sign = line.kind === "add" ? "+" : line.kind === "del" ? "−" : line.kind === "meta" ? "" : " ";
                  const side = line.kind === "del" ? "old" : "new";
                  const anchorLine = line.kind === "meta" ? null : side === "old" ? line.oldNumber ?? null : line.newNumber ?? null;
                  const thread = threadAt(side, anchorLine, line.kind === "meta" ? null : line.text);
                  return [
                    <CommentableRow key={`${h}-${l}`} target={target} path={file.path} side={side} line={anchorLine} lineText={line.kind === "meta" ? null : line.text} oldNumber={line.oldNumber ?? null} newNumber={line.newNumber ?? null} className={bg}>
                      <td className={`whitespace-pre pr-4 ${line.kind === "meta" ? "italic text-zinc-500" : "text-zinc-200"}`}><span aria-hidden className={`inline-block w-4 select-none ${line.kind === "add" ? "text-emerald-300" : line.kind === "del" ? "text-rose-300" : "text-zinc-600"}`}>{sign}</span>{content(l)}</td>
                    </CommentableRow>,
                    thread.length > 0 ? <DiffThreadRow key={`${h}-${l}-t`} threads={thread} botLogin={botLogin} lineText={line.kind === "meta" ? null : line.text} context={context} textAt={textAt} /> : null,
                  ];
                })];
              })}
              </DiffLinesProvider>
            </tbody>
          </table>
          {file.truncated && <p className="border-t border-white/10 px-4 py-2 text-xs text-zinc-500">This file has more changes than V19 shows inline. Open it on the server to see all of them.</p>}
        </div>
      )}
      <OtherThreads threads={threads.filter((thread) => !placed.has(thread.rootId))} botLogin={botLogin} context={context} />
    </details>
  );
}
