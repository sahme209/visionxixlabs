import Link from "next/link";
import { CircleDot, FileCode2, GitMerge, GitPullRequest, GitPullRequestClosed, MessageSquare } from "lucide-react";
import type { CodeResult } from "@/lib/integrations/forgejo/codeSearch";
import type { IssueSearchHit } from "@/lib/integrations/forgejo/forgejoSearch";
import { codeBlobPath, codeIssuePath, codePullPath, codeTreePath } from "@/lib/integrations/forgejo/codePaths";
import { relativeTime } from "./codeFormat";

/** Results of V19 Code search: code by file with highlighted lines, and pull request / issue hits. */

function Highlighted({ text, ranges }: { text: string; ranges: Array<[number, number]> }) {
  const parts: Array<{ text: string; hit: boolean }> = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start < at) continue;
    if (start > at) parts.push({ text: text.slice(at, start), hit: false });
    parts.push({ text: text.slice(start, end), hit: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  return <>{parts.map((part, index) => part.hit ? <mark key={index} className="rounded-sm bg-amber-300/25 px-px text-amber-50">{part.text}</mark> : <span key={index}>{part.text}</span>)}</>;
}

function blobLine(result: CodeResult, line?: number): string {
  return `${codeBlobPath(result.owner, result.name, result.ref, result.path)}${line ? `#L${line}` : ""}`;
}

export function CodeResults({ results }: { results: CodeResult[] }) {
  return (
    <ul className="space-y-3">
      {results.map((result) => {
        const slash = result.path.lastIndexOf("/");
        return (
          <li key={`${result.owner}/${result.name}:${result.path}`} className="overflow-hidden rounded-xl border border-white/10">
            <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[13px]">
              <FileCode2 aria-hidden className="h-4 w-4 text-zinc-500" />
              <Link href={codeTreePath(result.owner, result.name, result.ref)} className="text-zinc-400 hover:text-white hover:underline">{result.owner}/{result.name}</Link>
              <Link href={blobLine(result)} className="min-w-0 truncate font-mono text-[12px] hover:underline">
                <span className="text-zinc-500">{slash >= 0 ? result.path.slice(0, slash + 1) : ""}</span><span className="text-zinc-100">{result.path.slice(slash + 1)}</span>
              </Link>
              <span className="ml-auto text-[11px] text-zinc-500">{result.totalHits > 0 ? `${result.totalHits} line${result.totalHits === 1 ? "" : "s"}` : "file name"}</span>
            </div>
            {result.hits.length > 0 && (
              <pre className="overflow-x-auto py-1 font-mono text-[12px] leading-5">
                {result.hits.map((hit) => (
                  <Link key={hit.line} href={blobLine(result, hit.line)} aria-label={`Line ${hit.line}: ${hit.text.trim()}`} className="flex gap-3 px-3 hover:bg-white/[0.03]">
                    <span className="w-10 shrink-0 select-none text-right text-zinc-600">{hit.line}</span>
                    <span className="whitespace-pre text-zinc-300"><Highlighted text={hit.text} ranges={hit.ranges} /></span>
                  </Link>
                ))}
              </pre>
            )}
            {result.totalHits > result.hits.length && <Link href={blobLine(result, result.hits.at(-1)?.line)} className="block border-t border-white/[0.06] px-3 py-1.5 text-[11px] text-zinc-400 hover:text-white">{result.totalHits - result.hits.length} more in this file</Link>}
          </li>
        );
      })}
    </ul>
  );
}

const STATE_ICON = {
  pull: { open: <GitPullRequest aria-label="Open" className="h-4 w-4 text-emerald-300" />, merged: <GitMerge aria-label="Merged" className="h-4 w-4 text-violet-300" />, closed: <GitPullRequestClosed aria-label="Closed" className="h-4 w-4 text-rose-300" /> },
  issue: { open: <CircleDot aria-label="Open" className="h-4 w-4 text-emerald-300" />, merged: <CircleDot aria-label="Closed" className="h-4 w-4 text-violet-300" />, closed: <CircleDot aria-label="Closed" className="h-4 w-4 text-zinc-500" /> },
} as const;

export function IssueResults({ hits, now }: { hits: IssueSearchHit[]; now: Date }) {
  return (
    <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/10">
      {hits.map((hit) => (
        <li key={`${hit.owner}/${hit.name}#${hit.number}`} className="flex items-start gap-3 px-4 py-2.5 hover:bg-white/[0.02]">
          <span className="mt-0.5">{STATE_ICON[hit.kind][hit.state]}</span>
          <div className="min-w-0 flex-1">
            <Link href={hit.kind === "pull" ? codePullPath(hit.owner, hit.name, hit.number) : codeIssuePath(hit.owner, hit.name, hit.number)} className="text-[14px] text-zinc-100 hover:underline">{hit.title}</Link>
            {hit.labels.map((label) => <span key={label.name} className="ml-1.5 rounded-full border border-white/10 px-1.5 py-px text-[11px] text-zinc-300" style={label.color ? { borderColor: `#${label.color}66` } : undefined}>{label.name}</span>)}
            <p className="mt-0.5 text-[12px] text-zinc-500">{hit.owner}/{hit.name}#{hit.number} · {hit.author}{hit.updatedAt ? ` · updated ${relativeTime(hit.updatedAt, now)}` : ""}</p>
          </div>
          {hit.comments > 0 && <span className="inline-flex items-center gap-1 text-[12px] text-zinc-500"><MessageSquare aria-hidden className="h-3.5 w-3.5" />{hit.comments}</span>}
        </li>
      ))}
    </ul>
  );
}
