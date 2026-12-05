import Link from "next/link";
import { notFound } from "next/navigation";
import { BookOpen, FilePlus, FileSearch, GitBranch, GitCommitHorizontal, GitPullRequest, History, Rocket, Tag } from "lucide-react";
import { BranchPicker } from "@/components/cockpit/code/CodeClientBits";
import { GoToFileShortcut } from "@/components/cockpit/code/CodeFinder";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { CodeMarkdown } from "@/components/cockpit/code/CodeMarkdown";
import { TreeTable } from "@/components/cockpit/code/CodeViews";
import { languageShares, relativeTime, shortSha } from "@/components/cockpit/code/codeFormat";
import { codeBranchesPath, codeCommitPath, codeCommitsPath, codeComparePath, codeBlobPath, codeFindPath, codeReleasesPath, codeNewFilePath, codePullsPath, codeTreePath, hostingDeployPath } from "@/lib/integrations/forgejo/codePaths";
import { openCodeRepository } from "@/lib/integrations/forgejo/forgejoCode";
import { forgejoErrorCode } from "@/lib/integrations/forgejo/forgejoApi";
import { cleanRef, cleanRepoPath } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { codePageContext, SEGMENT } from "../../codeAccess";

export const dynamic = "force-dynamic";

/** Repository code browser: branch, folder listing, README and recent commits. */
export default async function CodeRepositoryPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ ref?: string; path?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const { organizationId } = await codePageContext(`/control/code/${owner}/${repo}`);
  const opened = await openCodeRepository(organizationId, owner, repo).catch(() => null);
  if (!opened || !opened.ok) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[opened?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  }
  const { client } = opened;
  try {
    const meta = await client.getRepository();
    if (!meta) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT.forgejo_not_found} action={{ href: "/control/code", label: "Back to Code" }} />;
    const ref = cleanRef(query.ref ?? "") ?? meta.defaultBranch;
    const path = cleanRepoPath(query.path ?? "") ?? "";
    const [branches, entries, commits, openPulls, languages, commitCount, releases] = await Promise.all([
      client.listBranches().catch(() => []),
      client.listTree(ref, path),
      client.listCommits(ref, 8, path || undefined).catch(() => []),
      client.listPulls("open", 1).catch(() => []),
      path ? Promise.resolve([]) : client.getLanguages(),
      client.countCommits(ref).catch(() => null),
      path ? Promise.resolve([]) : client.listReleases(1).catch(() => []),
    ]);
    if (entries === null) {
      return (
        <div className="space-y-6">
          <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" />
          <CodeUnavailable title="Nothing here" message={`There is no folder ${path ? `“${path}” ` : ""}on ${ref}. It may have been moved or the branch may be empty.`} action={{ href: codeTreePath(owner, repo, meta.defaultBranch), label: `Go to ${meta.defaultBranch}` }} />
        </div>
      );
    }
    const commitTitles = await client.commitTitles(entries.map((entry) => entry.lastCommitSha ?? "")).catch(() => ({} as Record<string, string>));
    const shares = languageShares(languages);
    const readme = entries.find((entry) => entry.kind === "file" && /^readme(\.(md|markdown|txt))?$/i.test(entry.name));
    const readmeFile = readme ? await client.readFile(ref, readme.path).catch(() => null) : null;
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const crumbs = path ? path.split("/").map((part, index, all) => ({ label: part, href: index === all.length - 1 ? undefined : codeTreePath(owner, repo, ref, all.slice(0, index + 1).join("/")) })) : [];
    const hrefFor = Object.fromEntries(branches.map((branch) => [branch.name, codeTreePath(owner, repo, branch.name, path)]));
    const branchPulls = openPulls.filter((pull) => pull.headRef === ref);
    const latest = commits[0];
    const baseDir = path;
    const resolveLink = (href: string) => {
      const [target] = href.split("#");
      const joined = cleanRepoPath([baseDir, target].filter(Boolean).join("/").split("/").reduce<string[]>((acc, part) => { if (part === "..") acc.pop(); else if (part !== ".") acc.push(part); return acc; }, []).join("/"));
      return joined ? codeBlobPath(owner, repo, ref, joined) : null;
    };

    return (
      <div className="space-y-5">
        <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={crumbs} />
        <GoToFileShortcut href={codeFindPath(owner, repo, ref)} />
        <div className="flex flex-wrap items-center gap-2">
          <BranchPicker branches={branches} current={ref} hrefFor={hrefFor} />
          <Link href={codeBranchesPath(owner, repo)} className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white"><GitBranch aria-hidden className="h-3.5 w-3.5" />{branches.length} branch{branches.length === 1 ? "" : "es"}</Link>
          <Link href={codeReleasesPath(owner, repo, "tags")} className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white"><Tag aria-hidden className="h-3.5 w-3.5" />Tags</Link>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {ref !== meta.defaultBranch && branchPulls.length === 0 && <Link href={codeComparePath(owner, repo, meta.defaultBranch, ref)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-400"><GitPullRequest aria-hidden className="h-3.5 w-3.5" />Open a pull request</Link>}
            <Link href={codeFindPath(owner, repo, ref)} title="Go to file (press t)" className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/5"><FileSearch aria-hidden className="h-3.5 w-3.5" />Go to file</Link>
            {branches.some((branch) => branch.name === ref) && <Link href={codeNewFilePath(owner, repo, ref, path)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/5"><FilePlus aria-hidden className="h-3.5 w-3.5" />Add file</Link>}
            <Link href={hostingDeployPath(owner, repo, ref)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/5"><Rocket aria-hidden className="h-3.5 w-3.5" />Deploy {ref} with V19 Hosting</Link>
          </div>
        </div>
        {branchPulls.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-sky-400/20 bg-sky-400/[0.05] px-3 py-2 text-[13px] text-sky-100">
            <GitPullRequest aria-hidden className="h-4 w-4" />
            {branchPulls.map((pull) => <Link key={pull.number} href={`${codePullsPath(owner, repo)}/${pull.number}`} className="underline underline-offset-2">#{pull.number} {pull.title}</Link>)}
          </div>
        )}
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="min-w-0 space-y-5">
            <div className="overflow-hidden rounded-xl border border-white/10">
              {latest && (
                <div className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[12px]">
                  <span className="font-medium text-zinc-200">{latest.authorName}</span>
                  <Link href={codeCommitPath(owner, repo, latest.sha)} className="min-w-0 flex-1 truncate text-zinc-400 hover:text-white hover:underline">{latest.title}</Link>
                  <Link href={codeCommitPath(owner, repo, latest.sha)} className="font-mono text-zinc-500 hover:text-white">{shortSha(latest.sha)}</Link>
                  <span className="text-zinc-500">{relativeTime(latest.date)}</span>
                  <Link href={codeCommitsPath(owner, repo, ref, path)} className="inline-flex items-center gap-1 font-medium text-zinc-300 hover:text-white"><History aria-hidden className="h-3.5 w-3.5" />{commitCount !== null && !path ? `${commitCount.toLocaleString("en-US")} commit${commitCount === 1 ? "" : "s"}` : "History"}</Link>
                </div>
              )}
              <div className="[&>div]:rounded-none [&>div]:border-0">
                <TreeTable entries={entries} commitTitles={entries.some((entry) => entry.lastCommitSha) ? commitTitles : undefined} parentHref={path ? codeTreePath(owner, repo, ref, parent) : undefined} hrefFor={(entry) => entry.kind === "dir" ? codeTreePath(owner, repo, ref, entry.path) : codeBlobPath(owner, repo, ref, entry.path)} />
              </div>
            </div>
            {readme && readmeFile?.kind === "text" && (
              <section className="overflow-hidden rounded-xl border border-white/10">
                <h2 className="flex items-center gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[13px] font-medium"><BookOpen aria-hidden className="h-4 w-4 text-zinc-500" />{readme.name}</h2>
                <div className="px-5 py-4">
                  {/\.(md|markdown)$/i.test(readme.name) ? <CodeMarkdown source={readmeFile.text.slice(0, 200_000)} resolveLink={resolveLink} /> : <pre className="whitespace-pre-wrap font-mono text-[12px] text-zinc-300">{readmeFile.text.slice(0, 100_000)}</pre>}
                </div>
              </section>
            )}
          </div>
          <aside className="space-y-4">
            <section className="rounded-xl border border-white/10 p-4">
              <h2 className="text-[13px] font-medium">About</h2>
              <p className="mt-2 text-[12px] leading-5 text-zinc-400">{meta.description || "No description."}</p>
              <dl className="mt-3 space-y-1.5 text-[12px] text-zinc-400">
                <div className="flex justify-between gap-2"><dt>Default branch</dt><dd className="font-mono text-zinc-200">{meta.defaultBranch}</dd></div>
                <div className="flex justify-between gap-2"><dt>Open pull requests</dt><dd className="text-zinc-200">{meta.openPullRequests}</dd></div>
                <div className="flex justify-between gap-2"><dt>Updated</dt><dd className="text-zinc-200">{relativeTime(meta.updatedAt)}</dd></div>
              </dl>
            </section>
            {!path && (
              <section className="rounded-xl border border-white/10 p-4">
                <h2 className="flex items-center justify-between text-[13px] font-medium"><Link href={codeReleasesPath(owner, repo)} className="hover:underline">Releases</Link>{releases.length > 0 && <span className="rounded-full bg-white/10 px-1.5 text-[12px] text-zinc-300">{releases.length}{releases.length === 20 ? "+" : ""}</span>}</h2>
                {(() => {
                  const top = releases.find((release) => !release.draft && !release.prerelease) ?? releases[0];
                  return top ? (
                    <Link href={codeReleasesPath(owner, repo)} className="mt-2 flex items-start gap-2 text-[12px]">
                      <Tag aria-hidden className="mt-0.5 h-4 w-4 text-emerald-300" />
                      <span className="min-w-0"><span className="block truncate text-zinc-100">{top.name}</span><span className="text-zinc-500">{top.tag} · {relativeTime(top.publishedAt)}</span></span>
                    </Link>
                  ) : <p className="mt-2 text-[12px] text-zinc-500">No releases yet. <Link href={codeReleasesPath(owner, repo, "tags")} className="text-zinc-400 hover:text-white hover:underline">See tags</Link></p>;
                })()}
              </section>
            )}
            {shares.length > 0 && (
              <section className="rounded-xl border border-white/10 p-4">
                <h2 className="text-[13px] font-medium">Languages</h2>
                <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-white/5" role="img" aria-label={shares.map((row) => `${row.name} ${row.percent.toFixed(1)}%`).join(", ")}>
                  {shares.map((row) => <span key={row.name} style={{ width: `${row.percent}%`, backgroundColor: row.color }} />)}
                </div>
                <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[12px]">
                  {shares.map((row) => <li key={row.name} className="inline-flex items-center gap-1.5 text-zinc-300"><span aria-hidden className="h-2 w-2 rounded-full" style={{ backgroundColor: row.color }} />{row.name}<span className="text-zinc-500">{row.percent.toFixed(1)}%</span></li>)}
                </ul>
              </section>
            )}
            <section className="rounded-xl border border-white/10 p-4">
              <h2 className="flex items-center gap-2 text-[13px] font-medium"><GitCommitHorizontal aria-hidden className="h-4 w-4 text-zinc-500" /><Link href={codeCommitsPath(owner, repo, ref, path)} className="hover:underline">Recent commits on {ref}</Link></h2>
              <ol className="mt-3 space-y-3">
                {commits.map((commit) => (
                  <li key={commit.sha} className="text-[12px]">
                    <Link href={codeCommitPath(owner, repo, commit.sha)} className="line-clamp-2 text-zinc-200 hover:underline">{commit.title}</Link>
                    <p className="mt-0.5 text-zinc-500"><span className="font-mono">{shortSha(commit.sha)}</span> · {commit.authorName} · {relativeTime(commit.date)}</p>
                  </li>
                ))}
                {commits.length === 0 && <li className="text-[12px] text-zinc-500">No commits yet.</li>}
              </ol>
            </section>
          </aside>
        </div>
      </div>
    );
  } catch (error) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[forgejoErrorCode(error)]} action={{ href: "/control/code", label: "Back to Code" }} />;
  }
}
