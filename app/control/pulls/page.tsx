import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2, CircleDashed, GitPullRequest, XCircle } from "lucide-react";
import { currentContext } from "@/lib/auth/currentContext";
import { listGithubPullsForV19 } from "@/lib/connectors/github/githubPullActions";
import { githubPullPath } from "@/lib/connectors/github/githubMergeCheckRun";

export const dynamic = "force-dynamic";

function MergeCheck({ state }: { state: string | null }) {
  if (state === "success") return <span className="inline-flex items-center gap-1 text-xs text-emerald-300"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden />Ready to merge</span>;
  if (state === "failure") return <span className="inline-flex items-center gap-1 text-xs text-rose-300"><XCircle className="h-3.5 w-3.5" aria-hidden />Blocked</span>;
  if (state === "pending") return <span className="inline-flex items-center gap-1 text-xs text-zinc-300"><CircleDashed className="h-3.5 w-3.5" aria-hidden />Waiting</span>;
  return <span className="text-xs text-zinc-500">No V19 rule</span>;
}

/** Open pull requests on the workspace's GitHub repositories: review, approve and merge them in V19. */
export default async function PullsPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/pulls");
  const data = await listGithubPullsForV19(String(context.organizationId)).catch(() => null);
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Pull requests</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Review, approve and merge changes on your GitHub repositories without leaving V19. Each pull request is checked against the same deploy rules that gate its environments, and V19 posts the result on GitHub as <span className="font-mono text-zinc-300">v19/merge-check</span>. Require that check in the branch&apos;s protection and a merge pressed on github.com waits for V19 too.</p>
      {!data && <p className="mt-6 text-sm text-zinc-300">Pull requests couldn&apos;t be read right now. Reload to try again.</p>}
      {data && data.repositories.length === 0 && <p className="mt-6 text-sm text-zinc-300">No GitHub repository is connected yet. Connect one under <Link href="/control/integrations" className="underline">Integrations</Link>.</p>}
      <div className="mt-6 space-y-6">
        {data?.repositories.map((repo) => (
          <section key={repo.repository} aria-label={repo.repository} className="rounded-xl border border-white/10">
            <h2 className="border-b border-white/8 px-4 py-3 font-mono text-sm text-zinc-200">{repo.repository}</h2>
            {!repo.ok && <p className="px-4 py-3 text-sm text-zinc-400">{repo.error === "github_not_connected" ? "The V19 GitHub App isn't installed on this repository." : "GitHub couldn't be read for this repository."}</p>}
            {repo.ok && repo.pulls.length === 0 && <p className="px-4 py-3 text-sm text-zinc-500">No open pull requests.</p>}
            <ul>
              {repo.pulls.map((pull) => {
                const [owner, name] = repo.repository.split("/") as [string, string];
                return (
                  <li key={pull.number} className="flex flex-wrap items-center justify-between gap-3 border-t border-white/5 px-4 py-3 first:border-t-0">
                    <Link href={githubPullPath(owner, name, pull.number)} className="flex min-w-0 items-start gap-2 hover:text-white">
                      <GitPullRequest className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" aria-hidden />
                      <span className="min-w-0"><span className="block truncate text-sm text-zinc-100">{pull.title}</span><span className="text-xs text-zinc-500">#{pull.number} by {pull.author || "unknown"} into {pull.targetBranch}{pull.draft ? " · draft" : ""}</span></span>
                    </Link>
                    <MergeCheck state={pull.mergeCheck} />
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
