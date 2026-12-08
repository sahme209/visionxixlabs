import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Pull requests and the V19 merge check — V19 Documentation",
 description: "Review, approve and merge GitHub pull requests inside V19, and make GitHub enforce V19's deploy rules with the v19/merge-check status.",
 alternates: { canonical: "/docs/pull-requests" },
};

const M = "/docs/whats-new/2026-12-05";

export default function PullRequestsDocsPage() {
 return <>
  <DocHeader kicker="Ship changes" title="Pull requests and the V19 merge check."
   summary="For repositories on GitHub, the whole review loop runs in V19: see the change, ask the right people to approve it, and merge it. GitHub keeps storing the code and the pull request. V19 decides whether the pull request may merge with the same rules that gate your deploys, and tells GitHub through the v19/merge-check status." />

  <DocSection id="where" kicker="01" title="Where to find it">
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>Desktop app: <strong>Repositories → Pull requests</strong>.</li>
    <li>Cockpit: <Link href="/control/code?source=github">Code</Link> (pull requests on GitHub).</li>
   </ul>
   <p>The list shows the open pull requests of every GitHub repository registered in V19, with the author, the V19 merge check of each and, when a V19 Runner tested the latest commit, its test result (Tests passed, Tests failed, Tests running and so on). A repository needs at least one enabled deploy rule (Cockpit → Governance → Branch deploy rules) for the merge check to apply.</p>
   <p>The list is in the order to act on it: tests failed first, then blocked by the merge check, ready to merge, waiting on checks or an approver, no V19 rule, and drafts last, newest first within each. Every row says its next step (for example <em>Read why the tests failed</em> or <em>Review and merge</em>). In the desktop app the pull requests of all repositories form one list with a chip per state and its count to show only that state; the list reads itself again every minute and when you come back to the window, and says when it was last updated. Opening a pull request whose tests failed lands on the test result. A repository GitHub can&apos;t read is a notice with Try again under the list. In the cockpit each repository keeps its own list in the same order.</p>
   <DocFigure src={`${M}/desktop-pull-requests.webp`} width={1600} height={678} alt="Repositories, Pull requests tab listing four open pull requests with check and merge-check states" caption="Open pull requests across payments-api and ledger-sync, with checks and the V19 merge check for each. Sample data." />
  </DocSection>

  <DocSection id="review" kicker="02" title="Review a pull request">
   <p>Open a pull request to see what it still needs before it can merge, then its checks, commits, reviews and the changed files with their diff.</p>
   <DocFigure src={`${M}/desktop-pull-request-detail.webp`} width={1600} height={933} alt="Pull request detail showing what the merge still needs, checks, commits and changed files" caption="One pull request: what it still needs before merging, then checks, commits and the diff." />
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li><strong>Ask for approval</strong> files one merge approval request for each environment the rule covers (subject <code>github:owner/repo</code>). It is valid for 7 days. Approvers decide it under Governance → Approvals, and V19 checks the pull request again straight after.</li>
    <li><strong>Merge</strong> is for owners and admins, and members with the apply permission. V19 checks again first and refuses a pull request that is closed, a draft, has new commits since you looked, or doesn&apos;t pass the merge check. The merge is pinned to the exact commit you reviewed, so a push in between makes GitHub refuse it.</li>
   </ul>
   <p>When a <Link href="/docs/runners">V19 Runner</Link> tested the latest commit, the desktop app shows <strong>Tests on V19 Runner</strong> above the changed files: passed, failed, timed out or cancelled, how long it took and how that compares with GitHub, each step with its time, and the end of the log (opened straight away when the tests failed). Choosing <code>v19/tests</code> in the checks list jumps there; in the cockpit it opens the job under Runners. While the tests wait or run, the result follows them live, and members who may apply changes can choose <strong>Stop tests</strong> (audited as <code>ci.job_cancel_requested</code>). After a failure, timeout or a cancel by a person, <strong>Run tests again</strong> tests the same commit again (audited as <code>ci.job_rerun_requested</code>).</p>
   <p>Approval requests are audited as <code>github.merge_approval_requested</code> and merges as <code>github.pull_merged</code>.</p>
  </DocSection>

  <DocSection id="merge-check" kicker="03" title="The v19/merge-check status">
   <p>V19 posts the commit status <code>v19/merge-check</code> on the newest commit of every open pull request into a branch a deploy rule covers. It is decided by the same rules that gate deploys:</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>the number of approvals the rule asks for;</li>
    <li>an approver who didn&apos;t write the change;</li>
    <li>an outside approver for changes written by AI coding agents;</li>
    <li>code owners;</li>
    <li>passing checks, including <code>v19/tests</code> from a <Link href="/docs/runners">V19 Runner</Link>.</li>
   </ul>
   <p>V19 checks a pull request again within seconds of a GitHub webhook for it (a new commit, a review, a finished check suite or another status), right after someone approves or rejects its merge in V19, and every five minutes to catch anything a webhook missed. It writes the status only when the verdict changes and ignores its own status, so it never loops. If V19 can&apos;t read the whole change (more than 300 changed files or 250 commits), the check fails rather than passes. Each status write is audited as <code>github.merge_check.posted</code>.</p>
  </DocSection>

  <DocSection id="enforce" kicker="04" title="Make GitHub enforce it">
   <p>Posting the status doesn&apos;t stop someone merging on github.com. To make it binding, an owner of the repository on GitHub:</p>
   <ol className="list-decimal space-y-2 pl-5 text-zinc-300">
    <li>Approves the V19 GitHub App&apos;s <strong>Commit statuses: read and write</strong> permission. GitHub asks each installation when the App&apos;s permissions change.</li>
    <li>Adds <code>v19/merge-check</code> as a required status check in the branch protection rule or ruleset for main.</li>
   </ol>
   <Callout variant="warning" title="Order matters">Do step 2 only after V19 is posting the status on that repository. Until then, GitHub would block every pull request waiting for a status that never arrives. Admin bypass, if your ruleset allows it, is unchanged.</Callout>
   <p>Once the permission is approved, V19 posts the status on the next check, usually within 5 minutes; it no longer waits for an old sign-in to the App to expire. When the merge check finds a pull request waiting only for someone&apos;s approval, V19 files the approval request for the author by itself, once for each environment and newest commit, so nobody has to press <strong>Ask for approval</strong> first. A new push replaces the request for the older commit. The approval rules don&apos;t change.</p>
  </DocSection>

  <DocSection id="related" kicker="05" title="Related">
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>Who may approve, and why the author can&apos;t: <Link href="/docs/approval-workflow">Approval workflow</Link>.</li>
    <li>Repositories on your own Git server instead of GitHub: <Link href="/docs/v19-code">V19 Code</Link>.</li>
    <li>What happens if GitHub or V19 is down: <Link href="/docs/break-glass">Break-glass runbook</Link>.</li>
   </ul>
  </DocSection>

  <DocFooterNav />
 </>;
}
