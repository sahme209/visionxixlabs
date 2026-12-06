import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2, CircleDashed, GitPullRequest, XCircle } from "lucide-react";
import { EmptyFigure } from "@/components/cockpit/EmptyFigure";
import { currentContext } from "@/lib/auth/currentContext";
import { listGithubPullsForV19 } from "@/lib/connectors/github/githubPullActions";
import { githubPullPath } from "@/lib/connectors/github/githubMergeCheckRun";
import { runnerTestsBadge } from "@/lib/ci/ciKernel";

export const dynamic = "force-dynamic";

function MergeCheck({ state }: { state: string | null }) {
  if (state === "success") return <span className="inline-flex items-center gap-1 text-xs text-emerald-300"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden />Ready to merge</span>;
  if (state === "failure") return <span className="inline-flex items-center gap-1 text-xs text-rose-300"><XCircle className="h-3.5 w-3.5" aria-hidden />Blocked</span>;
  if (state === "pending") return <span className="inline-flex items-center gap-1 text-xs text-zinc-300"><CircleDashed className="h-3.5 w-3.5" aria-hidden />Waiting</span>;
  return <span className="text-xs text-zinc-500">No V19 rule</span>;
}

/** V19 Runner's tests on the head commit; nothing when the runner didn't test it. */
function RunnerTests({ status }: { status?: string | null }) {
  const badge = runnerTestsBadge(status);
  if (!badge) return null;
  const colour = badge.tone === "green" ? "text-emerald-300" : badge.tone === "red" ? "text-rose-300" : badge.tone === "blue" ? "text-sky-300" : "text-zinc-400";
  return <span className={`text-xs ${colour}`}>{badge.label}</span>;
}

/** Open pull requests on the workspace's GitHub repositories: review, approve and merge them in V19. */
const CHECK_FILTERS = ["success", "failure", "pending"] as const;
type CheckFilter = typeof CHECK_FILTERS[number];

export default async function PullsPage({ searchParams }: { searchParams?: Promise<{ check?: string }> }) {
  const requested = (await searchParams)?.check;
  const filter = CHECK_FILTERS.find((f) => f === requested) as CheckFilter | undefined;
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/pulls");
  const data = await listGithubPullsForV19(String(context.organizationId)).catch(() => null);
  const all = (data?.repositories ?? []).flatMap((repo) => repo.pulls);
  const tally = (state: string | null) => all.filter((pull) => pull.mergeCheck === state).length;
  const cards: Array<{ label: string; value: number; tone?: "green" | "red" | "amber"; href: string; active: boolean }> = [
    { label: "Open pull requests", value: all.length, href: "/control/pulls", active: !filter },
    { label: "Ready to merge", value: tally("success"), tone: "green", href: "/control/pulls?check=success", active: filter === "success" },
    { label: "Blocked by a rule", value: tally("failure"), tone: "red", href: "/control/pulls?check=failure", active: filter === "failure" },
    { label: "Waiting on checks or approval", value: tally("pending"), tone: "amber", href: "/control/pulls?check=pending", active: filter === "pending" },
  ];
  const repositories = (data?.repositories ?? []).map((repo) => filter ? { ...repo, pulls: repo.pulls.filter((pull) => pull.mergeCheck === filter) } : repo);
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Pull requests</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Review, approve and merge changes on your GitHub repositories without leaving V19. Each pull request is checked against the same deploy rules that gate its environments, and V19 posts the result on GitHub as <span className="font-mono text-zinc-300">v19/merge-check</span>. Require that check in the branch&apos;s protection and a merge pressed on github.com waits for V19 too.</p>
      {!data && <p role="alert" className="mt-6 flex items-baseline gap-2 rounded-xl border border-white/10 px-4 py-3 text-sm text-zinc-300"><i aria-hidden="true" className="cockpit-state-dot" data-tone="red" />Pull requests couldn&apos;t be read right now. <Link href="/control/pulls" className="cockpit-link">Try again</Link></p>}
      {data && data.repositories.length === 0 && (
        <div className="cockpit-empty mt-6">
          <EmptyFigure kind="repositories" />
          <p className="cockpit-empty-title">No GitHub repository connected</p>
          <p className="cockpit-empty-text">Connect a repository and its open pull requests appear here with their merge check.</p>
          <Link className="cockpit-empty-action" href="/control/integrations">Connect GitHub</Link>
        </div>
      )}
      {data && data.repositories.length > 0 && (
        <nav aria-label="Open pull requests by merge check" className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {cards.map((card) => (
            <Link key={card.label} href={card.href} aria-current={card.active ? "true" : undefined} className="cockpit-card cockpit-card-link" data-tone={card.value > 0 ? card.tone : undefined}>
              <span className="cockpit-card-title block">{card.label}</span>
              <span className="cockpit-card-value block">{card.value}</span>
            </Link>
          ))}
        </nav>
      )}
      <div className="mt-6 space-y-4">
        {repositories.map((repo) => (
          <section key={repo.repository} aria-label={repo.repository} className="rounded-xl border border-white/10">
            <h2 className="flex items-baseline justify-between gap-3 border-b border-white/8 px-4 py-3 font-mono text-sm text-zinc-200">{repo.repository}{repo.ok && <span className="font-sans text-xs text-zinc-500">{repo.pulls.length} {filter ? "shown" : "open"}</span>}</h2>
            {!repo.ok && <p className="px-4 py-3 text-sm text-zinc-400">{repo.error === "github_not_connected" ? "The V19 GitHub App isn't installed on this repository." : "GitHub couldn't be read for this repository."}</p>}
            {repo.ok && repo.pulls.length === 0 && <p className="cockpit-empty-line px-4 py-3">{filter ? "No pull requests match this filter." : "No open pull requests."}</p>}
            <ul>
              {repo.pulls.map((pull) => {
                const [owner, name] = repo.repository.split("/") as [string, string];
                return (
                  <li key={pull.number} className="flex flex-wrap items-center justify-between gap-3 border-t border-white/5 px-4 py-3 first:border-t-0">
                    <Link href={githubPullPath(owner, name, pull.number)} className="flex min-w-0 items-start gap-2 hover:text-white">
                      <GitPullRequest className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" aria-hidden />
                      <span className="min-w-0"><span className="block truncate text-sm text-zinc-100">{pull.title}</span><span className="text-xs text-zinc-500">#{pull.number} by {pull.author || "unknown"} into {pull.targetBranch}{pull.draft ? " · draft" : ""}</span></span>
                    </Link>
                    <span className="flex shrink-0 items-center gap-3"><RunnerTests status={pull.tests} /><MergeCheck state={pull.mergeCheck} /></span>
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
