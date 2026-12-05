import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { BadgeCheck, CheckCircle2, CircleDashed, FileCode2, GitCommitHorizontal, GitPullRequest, ShieldQuestion, XCircle } from "lucide-react";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { CopyText } from "@/components/cockpit/code/CodeClientBits";
import { DIFF_LAYOUT_COOKIE, DiffLayoutToggle } from "@/components/cockpit/code/CodeReviewProgress";
import { DiffFileCard, fileAnchor } from "@/components/cockpit/code/CodeViews";
import { relativeTime, shortSha } from "@/components/cockpit/code/codeFormat";
import { codeCommitPath, codeCommitsPath, codePullPath, codeRepoPath, codeTreePath, v19RunPathForTarget } from "@/lib/integrations/forgejo/codePaths";
import { COMMIT_SHA } from "@/lib/integrations/forgejo/forgejoApi";
import { loadCommitView } from "@/lib/integrations/forgejo/forgejoHistory";
import { codePageContext, SEGMENT } from "../../../../codeAccess";

export const dynamic = "force-dynamic";

/** One commit: message, author and committer, signature, parents, the pull request it came from, checks and its diff. */
export default async function CodeCommitPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string; sha: string }>; searchParams: Promise<{ diff?: string }> }) {
  const { owner, repo, sha } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo) || !COMMIT_SHA.test(sha)) notFound();
  const query = await searchParams;
  const { organizationId } = await codePageContext(codeCommitPath(owner, repo, sha));
  const loaded = await loadCommitView(organizationId, owner, repo, sha).catch(() => ({ ok: false as const, error: "forgejo_api_failed" as const }));
  if (!loaded.ok) return <CodeUnavailable title={`${owner}/${repo}@${sha.slice(0, 7)}`} message={loaded.error === "forgejo_not_found" ? "This commit isn't in this repository." : FORGEJO_ERROR_TEXT[loaded.error] ?? FORGEJO_ERROR_TEXT.forgejo_api_failed} action={{ href: codeRepoPath(owner, repo), label: "Back to the code" }} />;
  const { meta, commit, diff, statuses, pull, remoteUrl } = loaded.data;
  const layout: "unified" | "split" = (query.diff ?? (await cookies()).get(DIFF_LAYOUT_COOKIE)?.value) === "split" ? "split" : "unified";
  const body = commit.message.split("\n").slice(1).join("\n").trim();
  const now = new Date();
  const origin = new URL(remoteUrl).origin;
  return (
    <div className="space-y-5">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={[{ label: "Commits", href: codeCommitsPath(owner, repo, meta.defaultBranch) }, { label: shortSha(commit.sha) }]} />
      <section className="overflow-hidden rounded-xl border border-white/10">
        <div className="space-y-2 px-5 py-4">
          <div className="flex flex-wrap items-start gap-3">
            <h1 className="min-w-0 flex-1 text-[18px] font-semibold text-zinc-100">{commit.title}</h1>
            <Link href={codeTreePath(owner, repo, commit.sha)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/5"><FileCode2 aria-hidden className="h-3.5 w-3.5" />Browse files</Link>
          </div>
          {body && <pre className="whitespace-pre-wrap font-sans text-[13px] leading-6 text-zinc-300">{body}</pre>}
          {pull && <p className="text-[12px]"><Link href={codePullPath(owner, repo, pull.number)} className="inline-flex items-center gap-1 text-violet-200 hover:underline"><GitPullRequest aria-hidden className="h-3.5 w-3.5" />Merged in #{pull.number} {pull.title}</Link></p>}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/10 bg-white/[0.02] px-5 py-2.5 text-[12px] text-zinc-400">
          <span><span className="font-medium text-zinc-200">{commit.authorName}</span> authored {relativeTime(commit.date, now)}{commit.committerName && commit.committerName !== commit.authorName ? <> · <span className="text-zinc-200">{commit.committerName}</span> committed {relativeTime(commit.committedAt, now)}</> : null}</span>
          {commit.verified && (commit.verified.ok
            ? <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 px-2 py-px text-emerald-200" title={commit.verified.reason}><BadgeCheck aria-hidden className="h-3.5 w-3.5" />Verified{commit.verified.signer ? ` · ${commit.verified.signer}` : ""}</span>
            : <span className="inline-flex items-center gap-1 rounded-full border border-white/12 px-2 py-px text-zinc-400" title={commit.verified.reason || "Not signed"}><ShieldQuestion aria-hidden className="h-3.5 w-3.5" />Unverified</span>)}
          <span className="ml-auto flex flex-wrap items-center gap-3">
            {(commit.parents ?? []).length > 0 && <span>{(commit.parents ?? []).length === 1 ? "1 parent" : `${(commit.parents ?? []).length} parents`} {(commit.parents ?? []).map((parent) => <Link key={parent} href={codeCommitPath(owner, repo, parent)} className="ml-1 font-mono text-zinc-300 hover:text-white hover:underline">{shortSha(parent)}</Link>)}</span>}
            <span className="inline-flex items-center gap-1">commit <code className="font-mono text-zinc-300">{commit.sha}</code><CopyText text={commit.sha} label="Copy the full SHA" compact /></span>
          </span>
        </div>
        {statuses.length > 0 && (
          <ul className="divide-y divide-white/[0.06] border-t border-white/10 text-[12px]">
            {statuses.map((status) => {
              const v19 = v19RunPathForTarget(status.targetUrl, origin, owner, repo);
              const state = status.state.toLowerCase();
              return (
                <li key={status.context} className="flex items-center gap-2 px-5 py-1.5">
                  {state === "success" ? <CheckCircle2 aria-label="Passed" className="h-4 w-4 text-emerald-300" /> : state === "failure" || state === "error" ? <XCircle aria-label="Failed" className="h-4 w-4 text-rose-300" /> : <CircleDashed aria-label="Running" className="h-4 w-4 text-amber-200" />}
                  {v19 ? <Link href={v19} className="font-medium text-zinc-200 hover:underline">{status.context}</Link> : <span className="font-medium text-zinc-200">{status.context}</span>}
                  <span className="truncate text-zinc-500">{status.description}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <div className="flex flex-wrap items-center gap-3">
        <p className="inline-flex items-center gap-2 text-[13px] text-zinc-300"><GitCommitHorizontal aria-hidden className="h-4 w-4 text-zinc-500" />{commit.files.length} file{commit.files.length === 1 ? "" : "s"} changed <span className="text-emerald-300">+{commit.additions}</span> <span className="text-rose-300">−{commit.deletions}</span></p>
        <span className="ml-auto"><DiffLayoutToggle layout={layout} /></span>
      </div>
      {diff === null ? <p className="rounded-xl border border-amber-300/30 bg-amber-300/[0.06] px-4 py-3 text-[13px] text-amber-100">This commit&apos;s diff is too large to show here. The file list above is complete; open it on the server to read it.</p> : (
        <div className="space-y-3">
          {diff.files.length > 1 && (
            <nav aria-label="Files in this commit" className="flex flex-wrap gap-x-3 gap-y-1 text-[12px]">
              {diff.files.map((file) => <a key={file.path} href={`#${fileAnchor(file.path)}`} className="font-mono text-zinc-400 hover:text-white">{file.path}</a>)}
            </nav>
          )}
          {diff.files.map((file) => <DiffFileCard key={file.path} layout={layout} file={file} owners={[]} flags={[]} waitingForOwner={false} viewHref={file.status === "deleted" ? undefined : `${codeRepoPath(owner, repo)}/blob?${new URLSearchParams({ ref: commit.sha, path: file.path }).toString()}`} />)}
          {diff.truncated && <p className="text-xs text-zinc-500">More files changed than V19 shows inline.</p>}
        </div>
      )}
    </div>
  );
}
