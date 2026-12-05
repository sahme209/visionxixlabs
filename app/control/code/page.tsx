import Link from "next/link";
import { BookMarked, GitPullRequest, Lock, RefreshCw, Star } from "lucide-react";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { CodeUnavailable, Pill } from "@/components/cockpit/code/CodeChrome";
import { relativeTime } from "@/components/cockpit/code/codeFormat";
import { codePullsPath, codeRepoPath } from "@/lib/integrations/forgejo/codePaths";
import { loadCodeWorkspace } from "@/lib/integrations/forgejo/forgejoCode";
import { createForgejoCodeClient, type CodeRepository } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { codePageContext } from "./codeAccess";

export const dynamic = "force-dynamic";

/**
 * V19 Code home: the repositories this workspace registered on its own
 * Forgejo / Gitea server, each opening the code browser and pull requests.
 */
export default async function CodeHomePage() {
  const { organizationId, canManage } = await codePageContext("/control/code");
  const workspace = await loadCodeWorkspace(organizationId).catch(() => null);
  const header = (
    <CockpitPageHeader
      title="Code"
      description="Browse, edit, rename and blame files, open pull requests, review them line by line or across a range of lines with V19's risk check and AI summary, suggest and apply changes, approve in V19 and merge, and track issues with templates, assignees, milestones and a board, all on your own V19 Code server."
      howItWorks={<>
        <p>V19 Code is your own Git server (Forgejo). V19 reads it with the token you connected; nothing here needs a GitHub account.</p>
        <p>Every pull request shows V19&apos;s merge check live: the same deploy rules that gate your environments decide whether it can merge. Merging from V19 runs that check again on the exact commit you reviewed, and the server&apos;s own branch protection still applies.</p>
        <p>GitHub stays connected as before. Repositories you keep on GitHub keep working the way they do today.</p>
      </>}
    />
  );
  if (!workspace) {
    return <div className="space-y-6">{header}<CodeUnavailable title="Connect your V19 Code server" message="Connect a Forgejo or Gitea server to browse its repositories and review pull requests here. GitHub stays connected as before." action={canManage ? { href: "/control/integrations/forgejo", label: "Connect a server" } : undefined} /></div>;
  }
  const repos = await Promise.all(workspace.repositories.slice(0, 60).map(async (repository) => {
    const client = createForgejoCodeClient(workspace.credential, { owner: repository.owner, name: repository.name });
    const meta: CodeRepository | null = await client.getRepository().catch(() => null);
    return { repository, meta };
  }));
  return (
    <div className="space-y-6">
      {header}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-500">Server: <span className="font-mono text-zinc-300">{workspace.credential.baseUrl}</span> · {repos.length} repositor{repos.length === 1 ? "y" : "ies"} registered</p>
        {canManage && <Link href="/control/integrations/forgejo" className="rounded-lg border border-white/12 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5">Server settings</Link>}
      </div>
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
                {meta?.defaultBranch && <span className="font-mono text-[11px]">{meta.defaultBranch}</span>}
                {meta?.updatedAt && <span>Updated {relativeTime(meta.updatedAt)}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
