import Link from "next/link";
import { notFound } from "next/navigation";
import { GitCommitHorizontal } from "lucide-react";
import { BranchPicker } from "@/components/cockpit/code/CodeClientBits";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { CommitList } from "@/components/cockpit/code/CodeHistoryViews";
import { codeBlobPath, codeCommitsPath, codeTreePath } from "@/lib/integrations/forgejo/codePaths";
import { loadCommitHistory } from "@/lib/integrations/forgejo/forgejoHistory";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

/** Commit history of a branch, or of one file or folder on it, grouped by day with each commit's checks. */
export default async function CodeCommitsPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ ref?: string; path?: string; page?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const { organizationId } = await codePageContext(codeCommitsPath(owner, repo, query.ref ?? "", query.path ?? ""));
  const loaded = await loadCommitHistory(organizationId, owner, repo, { ref: query.ref, path: query.path, page: Number(query.page) || 1 }).catch(() => ({ ok: false as const, error: "forgejo_api_failed" as const }));
  if (!loaded.ok) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={loaded.error === "ref_not_found" ? `There is no branch, tag or commit called “${query.ref}”.` : FORGEJO_ERROR_TEXT[loaded.error] ?? FORGEJO_ERROR_TEXT.forgejo_api_failed} action={{ href: codeCommitsPath(owner, repo, ""), label: "Back to history" }} />;
  }
  const { meta, ref, path, branches, commits, checks, page, hasMore, total, signaturesRead } = loaded.data;
  const hrefFor = Object.fromEntries(branches.map((branch) => [branch.name, codeCommitsPath(owner, repo, branch.name, path)]));
  return (
    <div className="space-y-4">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={[{ label: "Commits" }]} />
      <div className="flex flex-wrap items-center gap-3">
        <BranchPicker branches={branches} current={ref} hrefFor={hrefFor} />
        <h1 className="inline-flex items-center gap-2 text-[15px] font-medium text-zinc-100">
          <GitCommitHorizontal aria-hidden className="h-4 w-4 text-zinc-500" />
          {path ? <>History of <Link href={codeBlobPath(owner, repo, ref, path)} className="font-mono text-sky-200 hover:underline">{path}</Link></> : <>Commits on {ref}</>}
        </h1>
        {total !== null && <span className="text-[12px] text-zinc-500">{total.toLocaleString("en-US")} commit{total === 1 ? "" : "s"}</span>}
        {path && <Link href={codeCommitsPath(owner, repo, ref)} className="ml-auto text-[12px] text-zinc-400 hover:text-white">Show every commit</Link>}
      </div>
      {!signaturesRead && commits.length > 0 && <p className="text-xs text-zinc-500">The server couldn&rsquo;t check signatures for this page, so no signature badges are shown. Open a commit to see its signature.</p>}
      {commits.length === 0 ? (
        <p className="rounded-xl border border-white/10 px-4 py-8 text-center text-[13px] text-zinc-400">{page > 1 ? "No older commits." : path ? `No commits on ${ref} touch ${path}.` : "No commits yet."} <Link href={codeTreePath(owner, repo, ref)} className="text-sky-200 hover:underline">Browse the code</Link></p>
      ) : <CommitList owner={owner} name={repo} commits={commits} checks={checks} now={new Date()} />}
      {(page > 1 || hasMore) && (
        <nav aria-label="Commit pages" className="flex justify-center gap-2">
          {page > 1 && <Link href={codeCommitsPath(owner, repo, ref, path, page - 1)} className="cockpit-btn cockpit-btn-sm">Newer</Link>}
          {hasMore && <Link href={codeCommitsPath(owner, repo, ref, path, page + 1)} className="cockpit-btn cockpit-btn-sm">Older</Link>}
        </nav>
      )}
    </div>
  );
}
