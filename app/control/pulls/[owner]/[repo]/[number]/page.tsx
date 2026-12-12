import type { ReactNode } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CheckCircle2, CircleDashed, ExternalLink, FileDiff, GitCommitHorizontal, GitMerge, GitPullRequest, MonitorPlay, ShieldCheck, Users, XCircle } from "lucide-react";
import { currentContext } from "@/lib/auth/currentContext";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";
import { readGithubPullForV19, type GithubPullDetail } from "@/lib/connectors/github/githubPullActions";
import { parseUnifiedDiff, type DiffFile } from "@/lib/integrations/forgejo/unifiedDiff";
import type { Requirement } from "@/lib/integrations/forgejo/mergeRequirements";
import { DiffFileCard } from "@/components/cockpit/code/CodeViews";
import { GithubPullActions } from "@/components/cockpit/pulls/GithubPullActions";
import { PullApprovalDecision } from "@/components/cockpit/pulls/PullApprovalDecision";
import { commitTestJobId } from "@/lib/ci/ciJobHttp";
import { listPreviewVisitsForPull } from "@/lib/preview/previewStore";
import { agoWords, lookEndedAt, lookIsEarlier, lookNoteLine, lookSummary, visitSentence } from "@/lib/preview/previewKernel";

export const dynamic = "force-dynamic";
const SEGMENT = /^[A-Za-z0-9_.-]{1,100}$/;

const ERROR_TEXT: Record<string, string> = {
  repository_not_registered: "This repository isn't registered in this workspace. Add it under Integrations → GitHub.",
  github_not_connected: "The V19 GitHub App isn't installed on this repository.",
  github_auth_failed: "GitHub refused V19's App token. Reconnect GitHub under Integrations.",
  github_api_failed: "GitHub couldn't be read right now. Reload to try again.",
};

function StateIcon({ state }: { state: Requirement["state"] }) {
  if (state === "ok") return <CheckCircle2 aria-label="Done" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />;
  if (state === "failed") return <XCircle aria-label="Blocking" className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />;
  return <CircleDashed aria-label="Waiting" className="mt-0.5 h-4 w-4 shrink-0 text-zinc-300" />;
}

function checkTone(state: string) {
  return state === "success" ? "ok" : state === "failure" || state === "error" ? "failed" : "waiting";
}

function Card({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <h2 className="flex items-center gap-2 text-[13px] font-medium text-zinc-100">{icon}{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** GitHub's per-file patch as the diff card V19 Code uses. */
function toDiffFile(file: GithubPullDetail["files"][number]): DiffFile {
  const status: DiffFile["status"] = file.status === "added" ? "added" : file.status === "removed" ? "deleted" : file.status === "renamed" ? "renamed" : "modified";
  const parsed = file.patch ? parseUnifiedDiff(`diff --git a/${file.path} b/${file.path}\n--- a/${file.path}\n+++ b/${file.path}\n${file.patch}\n`).files[0] : undefined;
  return { path: file.path, previousPath: file.previousPath, status, binary: !file.patch && file.additions + file.deletions === 0, additions: file.additions, deletions: file.deletions, hunks: parsed?.hunks ?? [], truncated: !file.patch && file.additions + file.deletions > 0 };
}

/** One GitHub pull request, reviewed, approved and merged in V19. */
export default async function GithubPullPage({ params }: { params: Promise<{ owner: string; repo: string; number: string }> }) {
  const { owner, repo, number: raw } = await params;
  const number = Number.parseInt(raw, 10);
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo) || !Number.isInteger(number) || number < 1 || String(number) !== raw) notFound();
  const context = await currentContext();
  if (!context.isAuthenticated || !context.organizationId || !context.userId) redirect(`/auth/signin?callbackUrl=/control/pulls/${owner}/${repo}/${number}`);
  const result = await readGithubPullForV19({ organizationId: String(context.organizationId), owner, name: repo, number, actorUserId: String(context.userId) }).catch(() => null);
  if (result && !result.ok && result.error === "pull_request_not_found") notFound();
  const back = <Link href="/control/code?source=github" className="text-xs text-zinc-400 hover:text-white">← Code</Link>;
  if (!result || !result.ok) return <div>{back}<p className="mt-6 text-sm text-zinc-300">{ERROR_TEXT[result?.error ?? ""] ?? ERROR_TEXT.github_api_failed}</p></div>;
  const pull = result.data;
  // The V19 Runner job behind v19/tests, so that check opens its steps and log.
  const testJobId = await commitTestJobId(String(context.organizationId), `${owner}/${repo}`, pull.headSha);
  // Who opened this change in the desktop preview window before merging. None is normal and is not shown.
  const looks = await listPreviewVisitsForPull(String(context.organizationId), `${owner}/${repo}`, number, pull.headSha, String(context.userId)).catch(() => []);
  const canMerge = context.roles.some((role) => hasPermission(role as OrgRole, "actions:apply"));
  const base = `/api/control/pulls/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}`;
  const covered = pull.verdict.environments.length > 0;
  const needsApproval = covered && pull.verdict.approvedIn === undefined && (pull.verdict.reasons.includes("approval_missing") || pull.verdict.reasons.includes("approval_from_contributor"));
  const isAdmin = context.roles.includes("owner") || context.roles.includes("admin");
  const decisions = pull.approvals.map((approval) => {
    const inGroup = approval.groupMemberIds ? approval.groupMemberIds.includes(String(context.userId)) : isAdmin;
    const blocked = approval.requestedByYou ? "You asked for this approval, so someone else has to decide it." : approval.youDecided ? "You already approved this." : !inGroup ? (approval.groupMemberIds ? "Only members of this environment's approver group can decide." : "Only owners and admins can decide.") : null;
    return { approval, blocked, mine: approval.status === "pending" && blocked === null };
  });
  const mergeReady = pull.verdict.state === "success" && !pull.draft;
  const headline = pull.merged ? "Merged" : !pull.open ? "Closed" : mergeReady ? "Ready to merge" : decisions.some((d) => d.mine) ? "Needs your approval" : decisions.some((d) => d.approval.status === "pending") ? "Waiting for someone to approve" : needsApproval ? "Needs an approval" : "Waiting on checks";
  const additions = pull.files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = pull.files.reduce((sum, file) => sum + file.deletions, 0);

  return (
    <div className="space-y-6">
      {back}
      <header>
        <p className="font-mono text-xs text-zinc-500">{pull.repository}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-[-0.03em]">{pull.title} <span className="font-normal text-zinc-500">#{pull.number}</span></h1>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-zinc-400">
          {pull.merged ? <GitMerge className="h-4 w-4 text-violet-300" aria-label="Merged" /> : <GitPullRequest className="h-4 w-4 text-emerald-300" aria-label={pull.open ? "Open" : "Closed"} />}
          <span>{pull.merged ? "Merged" : pull.open ? (pull.draft ? "Draft" : "Open") : "Closed"} · {pull.author || "unknown"} wants to merge <span className="font-mono text-zinc-300">{pull.headRef}</span> into <span className="font-mono text-zinc-300">{pull.targetBranch}</span>{pull.fork ? " from a fork" : ""}</span>
          <a href={pull.htmlUrl} className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-200" target="_blank" rel="noreferrer">On GitHub<ExternalLink className="h-3 w-3" aria-hidden /></a>
        </p>
      </header>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          {pull.body.trim() && <Card title="Description" icon={<GitPullRequest className="h-4 w-4" aria-hidden />}><p className="whitespace-pre-wrap text-sm leading-6 text-zinc-300">{pull.body.slice(0, 20_000)}</p></Card>}
          <Card title={`Files changed (${pull.files.length}) · +${additions} −${deletions}`} icon={<FileDiff className="h-4 w-4" aria-hidden />}>
            <div className="space-y-3">
              {pull.files.map((file) => <DiffFileCard key={file.path} file={toDiffFile(file)} owners={[]} flags={[]} waitingForOwner={(pull.verdict.filesWaitingForOwners ?? []).includes(file.path)} />)}
              {!pull.filesComplete && <p className="text-xs text-zinc-500">More files changed than V19 shows here.</p>}
            </div>
          </Card>
          <Card title={`Commits (${pull.commits.length})`} icon={<GitCommitHorizontal className="h-4 w-4" aria-hidden />}>
            <ul className="space-y-1.5 text-sm">{pull.commits.map((commit) => <li key={commit.sha} className="flex gap-2"><span className="font-mono text-xs text-zinc-500">{commit.sha.slice(0, 7)}</span><span className="text-zinc-300">{commit.message}</span><span className="text-xs text-zinc-500">{commit.author}</span></li>)}</ul>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card title="V19 merge check" icon={<ShieldCheck className="h-4 w-4" aria-hidden />}>
            <p className="mb-3 text-base font-medium text-zinc-50" data-ready={mergeReady ? "true" : undefined}>{headline}</p>
            {!covered ? <p className="text-sm text-zinc-400">No V19 deploy rule covers {pull.targetBranch}, so only GitHub&apos;s own branch protection applies.</p> : (
              <ul className="space-y-2">{pull.requirements.map((item) => <li key={item.label} className="flex gap-2 text-sm"><StateIcon state={item.state} /><span><span className="text-zinc-100">{item.label}</span><span className="block text-xs text-zinc-400">{item.detail}</span></span></li>)}</ul>
            )}
            {covered && <p className="mt-3 text-xs text-zinc-500">Rules for {pull.verdict.environments.join(", ")}. {pull.statusPosted === "not_posted" ? "V19 can't post this on GitHub yet: approve the V19 App's “Commit statuses” permission on GitHub." : "Shown on GitHub as v19/merge-check."}</p>}
            {pull.open && decisions.length > 0 && (
              <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
                <h3 className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-zinc-400"><Users className="h-3.5 w-3.5" aria-hidden />Approvals</h3>
                {decisions.map(({ approval, blocked, mine }) => (
                  <div key={approval.id} className="text-sm text-zinc-300">
                    <p>{approval.environment}: {approval.status === "approved" ? "approved" : approval.status === "pending" ? "waiting" : approval.status} ({approval.approvals} of {approval.required})</p>
                    {approval.status === "pending" && (mine ? <PullApprovalDecision approvalId={approval.id} /> : <p className="mt-1 text-xs text-zinc-500">{blocked}</p>)}
                  </div>
                ))}
              </div>
            )}
            <div className="mt-4"><GithubPullActions base={base} headSha={pull.headSha} canMerge={canMerge} mergeReady={mergeReady} needsApproval={needsApproval} open={pull.open} /></div>
          </Card>
          {looks.length > 0 && (
            <Card title="Seen running" icon={<MonitorPlay className="h-4 w-4" aria-hidden />}>
              <p className="text-sm text-zinc-200">{lookSummary(looks, pull.headSha).line}</p>
              <ul className="mt-2 space-y-1.5 text-xs">{looks.map((visit) => <li key={visit.id} className={lookIsEarlier(visit, pull.headSha) ? "text-zinc-500" : "text-zinc-400"}>{visitSentence(visit, { earlierCommit: lookIsEarlier(visit, pull.headSha) ? visit.commitSha : null })} {agoWords(lookEndedAt(visit))}{visit.note ? <span className="block text-zinc-300">{lookNoteLine(visit)}</span> : null}</li>)}</ul>
              <p className="mt-3 text-xs text-zinc-500">Recorded from the desktop app&apos;s preview window. <Link href="/control/governance?tab=preview" className="underline">Preview window</Link></p>
            </Card>
          )}
          <Card title="Checks" icon={<CheckCircle2 className="h-4 w-4" aria-hidden />}>
            {pull.checks.filter((check) => check.name !== "v19/merge-check").length === 0 ? <p className="cockpit-empty-line">No checks on the latest commit yet.</p> : (
              <ul className="space-y-1.5">{pull.checks.filter((check) => check.name !== "v19/merge-check").map((check) => <li key={check.name} className="flex gap-2 text-sm"><StateIcon state={checkTone(check.state)} />{check.name === "v19/tests" && testJobId ? <Link href={`/control/runners/${testJobId}`} className="text-zinc-300 underline decoration-white/30 underline-offset-2 hover:text-white">{check.name}<span className="sr-only"> (steps and log)</span></Link> : <span className="text-zinc-300">{check.name}</span>}</li>)}</ul>
            )}
          </Card>
          <Card title="Reviews" icon={<Users className="h-4 w-4" aria-hidden />}>
            {pull.reviews.length === 0 ? <p className="cockpit-empty-line">No reviews on GitHub. Approving in V19 counts too.</p> : (
              <ul className="space-y-1 text-sm">{pull.reviews.map((review, index) => <li key={`${review.reviewer}-${index}`} className="text-zinc-300">{review.reviewer}: {review.state === "APPROVED" ? "approved" : review.state === "REQUEST_CHANGES" ? "asked for changes" : review.state.toLowerCase()}{review.onLatestCommit ? "" : " (earlier commit)"}</li>)}</ul>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
