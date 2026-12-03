import Link from "next/link";
import { File, Folder, FileSymlink, Package, ShieldAlert, Users } from "lucide-react";
import type { CodeTreeEntry } from "@/lib/integrations/forgejo/forgejoCodeClient";
import type { DiffFile } from "@/lib/integrations/forgejo/unifiedDiff";
import { FLAG_LABEL, type PullRiskFlag } from "@/lib/integrations/forgejo/pullRisk";
import { familyOf, highlightLine, TOKEN_CLASS, type Token } from "./highlight";
import { formatBytes } from "./codeFormat";
import { Pill } from "./CodeChrome";

/** Server-rendered file tree, file and diff views for V19 Code. */

function Tokens({ tokens }: { tokens: Token[] }) {
  return <>{tokens.map((token, index) => token.kind === "plain" ? token.text : <span key={index} className={TOKEN_CLASS[token.kind]}>{token.text}</span>)}</>;
}

export function TreeTable({ entries, hrefFor, parentHref }: { entries: CodeTreeEntry[]; hrefFor: (entry: CodeTreeEntry) => string; parentHref?: string }) {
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
                <span className="min-w-0 flex-1 truncate text-zinc-200">{entry.name}</span>
                {entry.kind === "file" && <span className="shrink-0 text-[11px] text-zinc-500">{formatBytes(entry.size)}</span>}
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
              <tr key={n} id={`L${n}`} className="target:bg-amber-300/10 hover:bg-white/[0.02]">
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

export function DiffFileCard({ file, owners, flags, waitingForOwner, viewHref }: { file: DiffFile; owners: string[]; flags: PullRiskFlag[]; waitingForOwner: boolean; viewHref?: string }) {
  const family = familyOf(file.path);
  const status = STATUS_TONE[file.status];
  const big = file.additions + file.deletions > 400;
  let oldBlock = false;
  let newBlock = false;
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
        {viewHref && <Link href={viewHref} className="ml-auto text-[11px] text-zinc-400 hover:text-white">View file</Link>}
      </summary>
      {file.binary ? <p className="px-4 py-4 text-xs text-zinc-500">Binary file. Not shown.</p> : file.hunks.length === 0 ? <p className="px-4 py-4 text-xs text-zinc-500">No line changes (mode or rename only).</p> : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-[12px] leading-5">
            <tbody>
              {file.hunks.map((hunk, h) => (
                [
                  <tr key={`h${h}`} className="bg-sky-400/[0.06]"><td colSpan={3} className="px-3 py-1 text-[11px] text-sky-200/80">{hunk.header}</td></tr>,
                  ...hunk.lines.map((line, l) => {
                    const forOld = line.kind === "del";
                    const result = highlightLine(line.text, family, forOld ? oldBlock : newBlock);
                    if (line.kind === "del") oldBlock = result.inBlock;
                    else if (line.kind === "add") newBlock = result.inBlock;
                    else if (line.kind === "context") { oldBlock = result.inBlock; newBlock = result.inBlock; }
                    const bg = line.kind === "add" ? "bg-emerald-400/[0.09]" : line.kind === "del" ? "bg-rose-400/[0.09]" : "";
                    const sign = line.kind === "add" ? "+" : line.kind === "del" ? "−" : line.kind === "meta" ? "" : " ";
                    return (
                      <tr key={`${h}-${l}`} className={bg}>
                        <td className="w-10 select-none px-2 text-right align-top text-zinc-600">{line.oldNumber ?? ""}</td>
                        <td className="w-10 select-none px-2 text-right align-top text-zinc-600">{line.newNumber ?? ""}</td>
                        <td className={`whitespace-pre pr-4 ${line.kind === "meta" ? "italic text-zinc-500" : "text-zinc-200"}`}><span aria-hidden className={`inline-block w-4 select-none ${line.kind === "add" ? "text-emerald-300" : line.kind === "del" ? "text-rose-300" : "text-zinc-600"}`}>{sign}</span>{line.kind === "meta" ? line.text : <Tokens tokens={result.tokens} />}</td>
                      </tr>
                    );
                  }),
                ]
              ))}
            </tbody>
          </table>
          {file.truncated && <p className="border-t border-white/10 px-4 py-2 text-xs text-zinc-500">This file has more changes than V19 shows inline. Open it on the server to see all of them.</p>}
        </div>
      )}
    </details>
  );
}
