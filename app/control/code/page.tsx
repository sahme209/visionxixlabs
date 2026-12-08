import Link from "next/link";
import { BookMarked, GitPullRequest, KanbanSquare, Lock, RefreshCw, Search, Star } from "lucide-react";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { CodeUnavailable, Pill } from "@/components/cockpit/code/CodeChrome";
import { GithubPullRequests, pullCheckFilter } from "@/components/cockpit/code/GithubPullRequests";
import { CodeQueuePanel } from "@/components/cockpit/code/CodeQueue";
import { CodeShortcut } from "@/components/cockpit/code/CodeFinder";
import { relativeTime } from "@/components/cockpit/code/codeFormat";
import { codePullsPath, codeRepoPath, codeSearchPath } from "@/lib/integrations/forgejo/codePaths";
import { loadCodeWorkspace } from "@/lib/integrations/forgejo/forgejoCode";
import { createForgejoCodeClient, type CodeRepository } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { loadWorkspaceQueue } from "@/lib/integrations/forgejo/forgejoWorkspace";
import { codePageContext } from "./codeAccess";

export const dynamic = "force-dynamic";

/**
 * Code: the workspace's repositories and pull requests in one place. Pull requests on GitHub are
 * listed here for every workspace; repositories on the workspace's own Forgejo / Gitea server
 * (V19 Code) appear beside them once that server is connected.
 */
export default async function CodeHomePage({ searchParams }: { searchParams?: Promise<{ source?: string | string[]; check?: string | string[] }> }) {
  const { organizationId, userId, canManage } = await codePageContext("/control/code");
  const params = await searchParams;
  const requested = params?.source;
  const workspace = await loadCodeWorkspace(organizationId).catch(() => null);
  const header = (
    <CockpitPageHeader
      title="Code"
      description="Your repositories and pull requests. Review each change against V19's deploy rules, merge it, and keep a record an auditor can read."
      howItWorks={<>
        <p>Pull requests on GitHub are listed here. Each one shows V19&apos;s merge check, which uses the same deploy rules that gate your environments; V19 also posts it on GitHub as v19/merge-check.</p>
        <p>V19 Code is your own Git server (Forgejo or Gitea). Once connected, its repositories appear here too: browse and search code, review line by line, run CI, track issues and download a signed change record for any pull request.</p>
        <p>Merging from V19 runs the merge check again on the exact commit you reviewed, and the server&apos;s own branch protection still applies.</p>
      </>}
    />
  );
  const source = workspace && requested !== "github" ? "v19" : "github";
  const switcher = workspace ? (
    <nav aria-label="Where the code lives" className="inline-flex rounded-full border border-white/10 p-0.5 text-[13px]">
      <Link href="/control/code?source=github" aria-current={source === "github" ? "page" : undefined} className={`rounded-full px-3 py-1 ${source === "github" ? "bg-white/10 text-white" : "text-zinc-400 hover:text-white"}`}>GitHub</Link>
      <Link href="/control/code" aria-current={source === "v19" ? "page" : undefined} className={`rounded-full px-3 py-1 ${source === "v19" ? "bg-white/10 text-white" : "text-zinc-400 hover:text-white"}`}>V19 Code</Link>
    </nav>
  ) : null;
  if (source === "github") {
    return (
      <div className="space-y-6">
        {header}
        {switcher}
        <GithubPullRequests organizationId={organizationId} viewerId={userId} filter={pullCheckFilter(params?.check)} />
        {!workspace && canManage && <p className="text-xs text-zinc-500">Keeping code on your own Git server? <Link href="/control/integrations/forgejo" className="underline underline-offset-4 hover:text-white">Connect V19 Code</Link> and its repositories appear here too.</p>}
      </div>
    );
  }
  if (!workspace) return null;
  const [repos, queue] = await Promise.all([
    Promise.all(workspace.repositories.slice(0, 60).map(async (repository) => {
      const client = createForgejoCodeClient(workspace.credential, { owner: repository.owner, name: repository.name });
      const meta: CodeRepository | null = await client.getRepository().catch(() => null);
      return { repository, meta };
    })),
    workspace.repositories.length > 0 ? loadWorkspaceQueue(organizationId).catch(() => null) : Promise.resolve(null),
  ]);
  return (
    <div className="space-y-6">
      {header}
      {switcher}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-500">Server: <span className="font-mono text-zinc-300">{workspace.credential.baseUrl}</span> · {repos.length} repositor{repos.length === 1 ? "y" : "ies"} registered</p>
        <span className="flex flex-wrap gap-2">
          {repos.length > 0 && <Link href="/control/code/board" className="cockpit-btn cockpit-btn-sm gap-1.5"><KanbanSquare aria-hidden className="h-3.5 w-3.5" />Board across repositories</Link>}
          {canManage && <Link href="/control/integrations/forgejo" className="cockpit-btn cockpit-btn-sm">Server settings</Link>}
        </span>
      </div>
      {repos.length > 0 && (
        <form action="/control/code/search" role="search" className="flex items-center gap-2 rounded-xl border border-white/12 bg-black/30 px-3 py-2 focus-within:border-sky-400/50">
          <Search aria-hidden className="h-4 w-4 text-zinc-500" />
          <label className="sr-only" htmlFor="code-home-search">Search code across every repository</label>
          <input id="code-home-search" name="q" placeholder="Search code across every repository, e.g. retry lang:ts" className="w-full bg-transparent text-[14px] text-zinc-100 outline-none placeholder:text-zinc-500" />
          <kbd aria-hidden className="rounded border border-white/15 px-1.5 text-[12px] text-zinc-500">/</kbd>
          <CodeShortcut keyName="/" href={codeSearchPath()} />
        </form>
      )}
      {queue && <CodeQueuePanel data={queue} />}
      {repos.length === 0 ? (
        <CodeUnavailable title="No repositories registered yet" message="Register a repository from your V19 Code server so V19 can show it here, check its pull requests and deploy it." action={canManage ? { href: "/control/integrations/forgejo", label: "Open server settings" } : undefined} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {repos.map(({ repository, meta }) => (
            <li key={repository.id} className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 transition hover:border-white/20 hover:bg-white/[0.035]">
              <div className="flex items-start justify-between gap-3">
                <Link href={codeRepoPath(repository.owner, repository.name)} className="min-w-0">
                  <span className="flex items-center gap-2 text-[14px] font-medium text-zinc-100"><BookMarked aria-hidden className="h-4 w-4 shrink-0 text-zinc-500" /><span className="truncate"><span className="text-zinc-400">{repository.owner}/</span>{repository.name}</span></span>
                </Link>
                <span className="flex shrink-0 gap-1">
                  {meta?.private && <Pill><Lock aria-hidden className="h-3 w-3" />Private</Pill>}
                  {meta?.mirror && <Pill tone="sky"><RefreshCw aria-hidden className="h-3 w-3" />Standby</Pill>}
                </span>
              </div>
              <p className="mt-2 line-clamp-2 min-h-[2.5rem] text-[12px] leading-5 text-zinc-400">{meta ? meta.description || "No description." : "The server didn't answer for this repository."}</p>
              <div className="mt-3 flex flex-wrap items-center gap-4 text-[12px] text-zinc-400">
                <Link href={codePullsPath(repository.owner, repository.name)} className="inline-flex items-center gap-1.5 hover:text-white"><GitPullRequest aria-hidden className="h-3.5 w-3.5" />{meta?.openPullRequests ?? 0} open</Link>
                {meta && <span className="inline-flex items-center gap-1.5"><Star aria-hidden className="h-3.5 w-3.5" />{meta.stars}</span>}
                {meta?.defaultBranch && <span className="font-mono text-[12px]">{meta.defaultBranch}</span>}
                {meta?.updatedAt && <span>Updated {relativeTime(meta.updatedAt)}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
