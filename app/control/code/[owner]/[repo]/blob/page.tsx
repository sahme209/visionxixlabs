import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, FileSearch, History, Pencil, ScanText, Trash2 } from "lucide-react";
import { BranchPicker, CopyText } from "@/components/cockpit/code/CodeClientBits";
import { GoToFileShortcut } from "@/components/cockpit/code/CodeFinder";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { CodeMarkdown } from "@/components/cockpit/code/CodeMarkdown";
import { FileLines } from "@/components/cockpit/code/CodeViews";
import { formatBytes, languageOf, relativeTime, shortSha } from "@/components/cockpit/code/codeFormat";
import { codeBlamePath, codeBlobPath, codeCommitPath, codeCommitsPath, codeFindPath, codeDeletePath, codeEditPath, codeTreePath } from "@/lib/integrations/forgejo/codePaths";
import { openCodeRepository } from "@/lib/integrations/forgejo/forgejoCode";
import { forgejoErrorCode } from "@/lib/integrations/forgejo/forgejoApi";
import { cleanRef, cleanRepoPath } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

/** One file on a branch: highlighted source with line links, or rendered Markdown. */
export default async function CodeBlobPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ ref?: string; path?: string; plain?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const { organizationId } = await codePageContext(`/control/code/${owner}/${repo}`);
  const opened = await openCodeRepository(organizationId, owner, repo).catch(() => null);
  if (!opened || !opened.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[opened?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  const { client } = opened;
  try {
    const meta = await client.getRepository();
    if (!meta) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT.forgejo_not_found} action={{ href: "/control/code", label: "Back to Code" }} />;
    const ref = cleanRef(query.ref ?? "") ?? meta.defaultBranch;
    const path = cleanRepoPath(query.path ?? "");
    if (!path) return <CodeUnavailable title="No file chosen" message="Pick a file from the repository." action={{ href: codeTreePath(owner, repo, ref), label: `Browse ${ref}` }} />;
    const [file, branches, history] = await Promise.all([client.readFile(ref, path), client.listBranches().catch(() => []), client.listCommits(ref, 1, path).catch(() => [])]);
    const parts = path.split("/");
    const crumbs = parts.map((part, index) => ({ label: part, href: index === parts.length - 1 ? undefined : codeTreePath(owner, repo, ref, parts.slice(0, index + 1).join("/")) }));
    const hrefFor = Object.fromEntries(branches.map((branch) => [branch.name, codeBlobPath(owner, repo, branch.name, path)]));
    const isMarkdown = /\.(md|markdown|mdx)$/i.test(path) && query.plain !== "1";
    const last = history[0];
    const serverUrl = `${meta.htmlUrl}/src/branch/${ref.split("/").map(encodeURIComponent).join("/")}/${parts.map(encodeURIComponent).join("/")}`;
    const dir = parts.slice(0, -1).join("/");
    const resolveLink = (href: string) => {
      const [target] = href.split("#");
      const joined = cleanRepoPath([dir, target].filter(Boolean).join("/").split("/").reduce<string[]>((acc, part) => { if (part === "..") acc.pop(); else if (part !== ".") acc.push(part); return acc; }, []).join("/"));
      return joined ? codeBlobPath(owner, repo, ref, joined) : null;
    };
    return (
      <div className="space-y-5">
        <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={crumbs} />
        <GoToFileShortcut href={codeFindPath(owner, repo, ref)} />
        <div className="flex flex-wrap items-center gap-2">
          <BranchPicker branches={branches} current={ref} hrefFor={hrefFor} />
          {last && <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-zinc-400"><History aria-hidden className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{last.authorName}: <Link href={codeCommitPath(owner, repo, last.sha)} className="hover:text-white hover:underline">{last.title}</Link></span><Link href={codeCommitPath(owner, repo, last.sha)} className="font-mono text-zinc-500 hover:text-white">{shortSha(last.sha)}</Link><span>{relativeTime(last.date)}</span><Link href={codeCommitsPath(owner, repo, ref, path)} className="ml-1 rounded-lg border border-white/12 px-2 py-0.5 text-[12px] text-zinc-200 hover:bg-white/5">History</Link></span>}
        </div>
        {!file ? (
          <CodeUnavailable title="File not found" message={`There is no file “${path}” on ${ref}.`} action={{ href: codeTreePath(owner, repo, ref), label: `Browse ${ref}` }} />
        ) : (
          <section className="overflow-hidden rounded-xl border border-white/10 bg-[#121212]">
            <div className="flex flex-wrap items-center gap-3 border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[12px] text-zinc-400">
              <span className="font-mono text-zinc-200">{parts[parts.length - 1]}</span>
              <span>{languageOf(path)}</span>
              <span>{formatBytes(file.size)}</span>
              {file.kind === "text" && <span>{file.text.split("\n").length.toLocaleString("en-US")} lines</span>}
              <span className="ml-auto flex items-center gap-2">
                {/\.(md|markdown|mdx)$/i.test(path) && <a href={`${codeBlobPath(owner, repo, ref, path)}${isMarkdown ? "&plain=1" : ""}`} className="rounded-lg border border-white/12 px-2 py-0.5 text-[12px] text-zinc-200 hover:bg-white/5">{isMarkdown ? "Source" : "Preview"}</a>}
                <a href={codeFindPath(owner, repo, ref)} className="inline-flex items-center gap-1 rounded-lg border border-white/12 px-2 py-0.5 text-[12px] text-zinc-200 hover:bg-white/5"><FileSearch aria-hidden className="h-3 w-3" />Go to file</a>
                {file.kind === "text" && <a href={codeBlamePath(owner, repo, ref, path)} className="inline-flex items-center gap-1 rounded-lg border border-white/12 px-2 py-0.5 text-[12px] text-zinc-200 hover:bg-white/5"><ScanText aria-hidden className="h-3 w-3" />Blame</a>}
                {file.kind === "text" && branches.some((branch) => branch.name === ref) && <a href={codeEditPath(owner, repo, ref, path)} className="inline-flex items-center gap-1 rounded-lg border border-white/12 px-2 py-0.5 text-[12px] text-zinc-200 hover:bg-white/5"><Pencil aria-hidden className="h-3 w-3" />Edit</a>}
                {branches.some((branch) => branch.name === ref) && <a href={codeDeletePath(owner, repo, ref, path)} aria-label={`Delete ${path}`} className="inline-flex items-center gap-1 rounded-lg border border-rose-400/25 px-2 py-0.5 text-[12px] text-rose-200 hover:bg-rose-400/10"><Trash2 aria-hidden className="h-3 w-3" />Delete</a>}
                {file.kind === "text" && <CopyText text={file.text} label="Copy" />}
                <a href={serverUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-[12px] hover:text-white">On server<ExternalLink aria-hidden className="h-3 w-3" /></a>
              </span>
            </div>
            {file.kind === "text" ? (isMarkdown ? <div className="px-6 py-5"><CodeMarkdown source={file.text.slice(0, 200_000)} resolveLink={resolveLink} /></div> : <FileLines path={path} text={file.text} />)
              : file.kind === "binary" ? <p className="px-4 py-8 text-center text-[13px] text-zinc-500">Binary file ({formatBytes(file.size)}). Open it on the server to download it.</p>
              : <p className="px-4 py-8 text-center text-[13px] text-zinc-500">This file is too large to show here ({formatBytes(file.size)}). Open it on the server.</p>}
          </section>
        )}
      </div>
    );
  } catch (error) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[forgejoErrorCode(error)]} action={{ href: "/control/code", label: "Back to Code" }} />;
  }
}
