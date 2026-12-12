import { TRIAL_RULE_LABEL } from "@/lib/integrations/forgejo/ruleTrials";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, GitCommitHorizontal, GitPullRequest, ShieldAlert, ShieldCheck } from "lucide-react";
import { BranchPicker, OpenPullForm } from "@/components/cockpit/code/CodeClientBits";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT, Pill } from "@/components/cockpit/code/CodeChrome";
import { DiffFileCard } from "@/components/cockpit/code/CodeViews";
import { relativeTime, shortSha } from "@/components/cockpit/code/codeFormat";
import { codeCommitPath, codeComparePath, codePullPath, codePullsPath } from "@/lib/integrations/forgejo/codePaths";
import { loadCompare, MAX_COMPARE_DIFFS } from "@/lib/integrations/forgejo/forgejoCode";
import { describePullRisk, FLAG_LABEL, RISK_LABEL } from "@/lib/integrations/forgejo/pullRisk";
import { codePageContext, SEGMENT } from "../../../codeAccess";
import { MESSAGE_RULE_TEXT } from "@/lib/integrations/forgejo/commitRules";
import { nameRuleFindings, TITLE_RULE_TEXT } from "@/lib/integrations/forgejo/nameRules";

export const dynamic = "force-dynamic";

/**
 * Compare two branches and open a pull request from V19. Shows the commits,
 * each commit's changes, V19's risk check and what merging into the target
 * branch will need, before anything is opened.
 */
export default async function CodeComparePage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ base?: string; head?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const { organizationId } = await codePageContext(codeComparePath(owner, repo));
  const result = await loadCompare(organizationId, owner, repo, (query.base ?? "").slice(0, 255), (query.head ?? "").slice(0, 255)).catch(() => ({ ok: false as const, error: "forgejo_api_failed" as const }));
  if (!result.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[result.error] ?? FORGEJO_ERROR_TEXT.forgejo_api_failed} action={{ href: codePullsPath(owner, repo), label: "Back to pull requests" }} />;
  const data = result.data;
  const { compare, risk, plan, branches, tags, bothBranches, base, head } = data;
  const refs = [...branches, ...tags.filter((tag) => !branches.some((branch) => branch.name === tag)).map((tag) => ({ name: tag, protected: false, tag: true }))];
  const repository = `${data.repository.owner}/${data.repository.name}`;
  const branchHrefs = (side: "base" | "head") => Object.fromEntries(refs.map((branch) => [branch.name, side === "base" ? codeComparePath(owner, repo, branch.name, head) : codeComparePath(owner, repo, base, branch.name)]));
  const commits = compare?.commits ?? [];
  const lastCommit = commits[commits.length - 1];
  const defaultTitle = commits.length === 1 ? lastCommit.title : head.replace(/^(feature|fix|chore|feat|bugfix|hotfix)\//, "").replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
  const needs = [
    plan.review ? (plan.approvals > 1 ? `${plan.approvals} approvals on the latest commit from people who didn't write it` : "an approval on the latest commit from someone other than the author") : null,
    plan.commitMessage ? `every commit message ${MESSAGE_RULE_TEXT[plan.commitMessage]}` : null,
    plan.authorDomains.length > 0 ? `commits authored at ${plan.authorDomains.join(", ")}` : null,
    plan.titleRules.length > 0 ? `a title that ${plan.titleRules.map((rule) => TITLE_RULE_TEXT[rule]).join(" and ")}` : null,
    plan.branchPatterns.length > 0 ? `a branch named like ${plan.branchPatterns.map((list) => list.join(" or ")).join("; and ")}` : null,
    plan.deployFirst.length > 0 ? `a successful deploy to ${plan.deployFirst.join(", ")} first` : null,
    plan.fileRules ? `file rules (${plan.fileRules})` : null,
    plan.secrets ? "no commit adding a credential" : null,
    plan.dependencies ? "no lockfile change the dependency policy blocks" : null,
    plan.codeOwners ? "approval from the code owners of changed files" : null,
    plan.conversations ? "every review conversation resolved" : null,
    plan.upToDate ? "the branch up to date with its target (the merge queue counts)" : null,
    plan.changeTicket ? "a change ticket (CHG, INC or REQ number)" : null,
    plan.tests ? (plan.checkNames.length > 0 ? `passing checks: ${plan.checkNames.join(", ")}` : "passing checks on the latest commit") : null,
  ].filter((item): item is string => item !== null);
  // A branch can't be renamed once the pull request is open, so say it before it is opened.
  const branchMisses = nameRuleFindings(plan.branchPatterns.map((branches) => ({ title: null, branches })), { title: "", headBranch: head }).branchMisses;

  return (
    <div className="space-y-4">
      <CodeRepoHeader owner={owner} name={repo} repo={data.meta} active="pulls" trail={[{ label: "Pull requests", href: codePullsPath(owner, repo) }, { label: "New" }]} />
      <div>
        <h1 className="text-2xl font-medium tracking-tight text-zinc-100">{bothBranches ? "Open a pull request" : "Compare changes"}</h1>
        <p className="mt-1 text-[13px] text-zinc-400">{bothBranches ? "Pick the branch with your changes and where it should go. V19 shows the risk and what merging will need before you open it." : "What changed between these two points, with V19's risk check. Pick two branches to open a pull request."}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2.5 text-[13px] text-zinc-400">
        <span>Into</span>
        <BranchPicker branches={refs} current={base} hrefFor={branchHrefs("base")} />
        <ArrowLeft aria-hidden className="h-4 w-4 text-zinc-500" />
        <span>from</span>
        <BranchPicker branches={refs} current={head} hrefFor={branchHrefs("head")} />
        {compare && <span className="ml-auto text-[12px]">{compare.totalCommits} commit{compare.totalCommits === 1 ? "" : "s"} · {data.files.length} file{data.files.length === 1 ? "" : "s"} · <span className="text-emerald-300">+{risk.totals.additions}</span> <span className="text-rose-300">−{risk.totals.deletions}</span></span>}
      </div>

      {refs.length < 2 ? (
        <p className="rounded-xl border border-white/10 px-4 py-6 text-center text-[13px] text-zinc-500">This repository has one branch. Push a branch with your changes first.</p>
      ) : base === head ? (
        <p className="rounded-xl border border-white/10 px-4 py-6 text-center text-[13px] text-zinc-500">Pick two different branches or tags to compare.</p>
      ) : data.existingPull ? (
        <p className="rounded-xl border border-sky-400/25 bg-sky-400/[0.05] px-4 py-3 text-[13px] text-sky-100"><GitPullRequest aria-hidden className="mr-2 inline h-4 w-4" />A pull request for these branches is already open: <Link href={codePullPath(owner, repo, data.existingPull.number)} className="font-medium underline">#{data.existingPull.number} {data.existingPull.title}</Link></p>
      ) : !compare ? (
        <p className="rounded-xl border border-white/10 px-4 py-6 text-center text-[13px] text-zinc-500">V19 couldn&apos;t compare these branches.</p>
      ) : compare.totalCommits === 0 ? (
        <p className="rounded-xl border border-white/10 px-4 py-6 text-center text-[13px] text-zinc-500"><span className="font-mono">{head}</span> has nothing that isn&apos;t already on <span className="font-mono">{base}</span>.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-4">
            {bothBranches && branchMisses.length > 0 && <p role="note" className="rounded-xl border border-rose-400/25 bg-rose-400/[0.05] px-4 py-3 text-[13px] text-rose-100">The branch <span className="font-mono">{head}</span> doesn&apos;t match {branchMisses.map((list) => list.join(" or ")).join("; nor ")}, so V19&apos;s merge check won&apos;t pass. A branch can&apos;t be renamed on an open pull request: push your changes under a matching name first.</p>}
            {bothBranches && <OpenPullForm repository={repository} base={base} head={head} defaultTitle={defaultTitle} needsTicket={plan.changeTicket} pullHrefPrefix={`${codePullsPath(owner, repo)}/`} />}
            <section>
              <h2 className="mb-2 text-[13px] font-medium text-zinc-200">Commits</h2>
              <ol className="overflow-hidden rounded-xl border border-white/10">
                {commits.map((commit) => (
                  <li key={commit.sha} className="flex items-center gap-3 border-b border-white/[0.06] px-4 py-2.5 last:border-0">
                    <GitCommitHorizontal aria-hidden className="h-4 w-4 text-zinc-500" />
                    <div className="min-w-0 flex-1"><Link href={codeCommitPath(owner, repo, commit.sha)} className="block truncate text-[13px] text-zinc-100 hover:underline">{commit.title}</Link><p className="text-[12px] text-zinc-500">{commit.authorName} · {relativeTime(commit.date)}</p></div>
                    <code className="rounded bg-white/5 px-2 py-0.5 font-mono text-[12px] text-zinc-300">{shortSha(commit.sha)}</code>
                  </li>
                ))}
              </ol>
              {compare.totalCommits > commits.length && <p className="mt-1 text-[12px] text-zinc-500">Showing {commits.length} of {compare.totalCommits} commits.</p>}
            </section>
            <section className="space-y-3">
              <h2 className="text-[13px] font-medium text-zinc-200">Changes{data.commitDiffs.length > 1 ? " by commit" : ""}</h2>
              {commits.length > MAX_COMPARE_DIFFS && <p className="text-[12px] text-zinc-500">Showing the newest {MAX_COMPARE_DIFFS} commits&apos; changes. The full diff is on the pull request once it&apos;s open.</p>}
              {data.commitDiffs.map((entry) => (
                <div key={entry.commit.sha} className="space-y-2">
                  {data.commitDiffs.length > 1 && <p className="text-[12px] text-zinc-400"><code className="font-mono text-zinc-300">{shortSha(entry.commit.sha)}</code> {entry.commit.title}</p>}
                  {entry.diff === null ? <p className="rounded-xl border border-white/10 px-4 py-3 text-[12px] text-zinc-500">This commit&apos;s changes are too large to show here.</p> : entry.diff.files.map((file) => (
                    <DiffFileCard key={`${entry.commit.sha}-${file.path}`} file={file} owners={[]} flags={risk.fileFlags[file.path] ?? []} waitingForOwner={false} />
                  ))}
                </div>
              ))}
            </section>
          </div>

          <aside className="space-y-4">
            <section className={`rounded-xl border p-4 ${risk.level === "critical" ? "border-rose-400/30 bg-rose-400/[0.05]" : "border-white/10 bg-white/[0.02]"}`}>
              <h2 className="flex items-center gap-2 text-[13px] font-medium text-zinc-100"><ShieldAlert aria-hidden className={`h-4 w-4 ${risk.level === "critical" ? "text-rose-300" : risk.level === "low" ? "text-emerald-300" : "text-amber-200"}`} />{RISK_LABEL[risk.level]}</h2>
              <p className="mt-2 text-[12px] text-zinc-400">{describePullRisk(risk)}</p>
              {risk.findings.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {risk.findings.slice(0, 6).map((finding) => (
                    <li key={finding.flag} className="text-[12px]">
                      <Pill tone={finding.flag === "possible_secret" ? "rose" : "amber"}>{FLAG_LABEL[finding.flag]}</Pill>
                      <p className="mt-1 text-zinc-300">{finding.text}</p>
                    </li>
                  ))}
                </ul>
              )}
              {risk.findings.some((finding) => finding.flag === "possible_secret") && <p className="mt-3 text-[12px] text-rose-200">Remove the secret and rotate it before opening this. Once pushed, it stays in the branch history.</p>}
            </section>
            {bothBranches && <section className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <h2 className="flex items-center gap-2 text-[13px] font-medium text-zinc-100"><ShieldCheck aria-hidden className="h-4 w-4 text-sky-300" />To merge into {base}</h2>
              {plan.environments.length === 0 ? (
                <p className="mt-2 text-[12px] text-zinc-400">No V19 deploy rule covers {base}; only the server&apos;s own branch protection applies.</p>
              ) : (
                <>
                  <p className="mt-2 text-[12px] text-zinc-400">{base} feeds {plan.environments.join(", ")}. V19&apos;s merge check will need:</p>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-[12px] text-zinc-300">{needs.map((item) => <li key={item}>{item}</li>)}</ul>
                  {plan.trial.length > 0 && <p className="mt-2 text-[12px] text-zinc-400">On trial, shown but not blocking: {plan.trial.map((rule) => TRIAL_RULE_LABEL[rule]).join(", ")}.</p>}
                </>
              )}
            </section>}
          </aside>
        </div>
      )}
    </div>
  );
}
