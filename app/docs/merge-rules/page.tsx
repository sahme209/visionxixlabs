import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocGlance, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Merge rules, merge queue and merge when ready — V19 Documentation",
 description: "V19 Code merge rules per environment: approvals, commit and title rules, file rules, blocked credentials, dependency review, deploy before merging, a merge queue, merge when ready, trials and second-person exceptions.",
 alternates: { canonical: "/docs/merge-rules" },
};

const M = "/docs/whats-new/2026-12-12";
const a = "underline underline-offset-2";

export default function MergeRulesDocsPage() {
 return <>
  <DocHeader kicker="Ship changes" title="Merge rules: what a pull request needs before it lands"
   summary="On V19 Code, each environment says what a pull request into its branches must show before it merges. V19 checks every rule on the exact commit, says what is missing in plain words, and never passes a rule it could not read." />
  <DocGlance items={[
   { label: "Where", text: <>Set rules in the cockpit under Integrations → V19 Code. See them on every pull request&apos;s merge checklist.</> },
   { label: "Who", text: "Owners and admins set rules. Anyone who may merge can queue a pull request or ask for an exception." },
   { label: "Never", text: "A rule V19 can't read fails or waits. It never passes by default." },
   { label: "Cost", text: "Included with V19 Code." },
  ]} />
  <Callout variant="info" title="V19 Code repositories only">These rules apply to repositories on your <Link href="/docs/v19-code" className={a}>V19 Code</Link> server (Forgejo or Gitea). For GitHub repositories, GitHub&apos;s own branch protection applies and V19 adds its <Link href="/docs/pull-requests" className={a}>merge check</Link>.</Callout>
  <DocFigure src={`${M}/merge-rules.webp`} width={1600} height={1068} alt="Cockpit Integrations, V19 Code: the merge rules of Production and Staging, each Enforced or On trial, with what a rule on trial would have held in the last 30 days" caption="Each environment&apos;s rules, enforced or on trial. A rule on trial shows what it would have stopped before you enforce it. Sample data." />

  <DocSection id="how" kicker="01" title="How rules work">
   <p>A rule belongs to an environment and applies to pull requests into any branch that deploys to it. When a branch deploys to several environments, the rules combine and the strictest wins. V19 posts the result to the server as <code>v19/merge-check</code>, shows it on the pull request&apos;s merge checklist and on the compare page before the pull request is opened, and checks it again at the moment of merging.</p>
   <p>Every change to a rule is in the audit log with the setting before and after.</p>
  </DocSection>

  <DocSection id="rules" kicker="02" title="The rules you can switch on">
   <ul className="list-disc space-y-2 pl-5">
    <li><strong>Approvals needed</strong> (1 to 6), from people who didn&apos;t write or commit any of the change. The checklist says &quot;has 1 of 2&quot;.</li>
    <li><strong>Commit messages</strong>: name a ticket (CHG, INC, REQ or a key like ABC-123) or follow Conventional Commits. <strong>Commit authors</strong>: only email addresses at your domains.</li>
    <li><strong>Pull request title and branch name</strong>: the same title choices, and up to five branch patterns such as <code>feature/*</code> or <code>release/v?.*</code>.</li>
    <li><strong>Resolve every conversation</strong> on the diff before merging.</li>
    <li><strong>Up to date before merging</strong>: the branch must hold the target&apos;s latest commit. <strong>Update branch</strong> on the page brings it up to date.</li>
    <li><strong>Deploy before merging</strong>: the exact commit must have deployed successfully to the environments you tick (up to three), or to its pull request preview on V19 Hosting.</li>
    <li><strong>File rules</strong>: protected paths (<code>infra/prod/</code>, <code>**/*.pem</code>), blocked file types and a largest file size.</li>
    <li><strong>Block credentials</strong>: AWS keys, private keys, GitHub, GitLab, Slack, npm, Stripe live keys and more, checked in every commit. A credential added and later removed still fails, because it stays in the history. V19 keeps only its kind, place and a fingerprint, never the value.</li>
    <li><strong>Dependency review</strong>: reads npm, Cargo, Go and pip lockfiles at the commit the branch started from and at its head. You choose which findings block. V19 does not look up known vulnerabilities; that stays with your scanners.</li>
    <li><strong>Signed commits and linear history</strong> are read from the server&apos;s branch protection. V19 shows who signed each commit and calls a commit signed with someone else&apos;s key &quot;Signed by someone else&quot;, where the server alone would say Verified.</li>
    <li><strong>Release tags only through V19</strong>: tags matching your patterns (<code>v*</code>) can be made only by V19, and only on merged code. The server refuses everyone else.</li>
   </ul>
  </DocSection>

  <DocSection id="trial" kicker="03" title="Try a rule before enforcing it">
   <p>Put a rule <strong>on trial</strong> for an environment and V19 works it out on every pull request without holding anything. The checklist marks the line Trial (&quot;would wait&quot;, &quot;would fail&quot;), and the cockpit counts how many pull requests and merges it would have stopped in the last 30 days. Enforce it once it stops only what it should.</p>
  </DocSection>

  <DocSection id="exceptions" kicker="04" title="Exceptions, approved by a second person">
   <p>Where an environment allows exceptions, someone who may merge can ask to skip a shape rule for one pull request, with a written reason. A second person decides, in the same approval queues as deploys. They can&apos;t be the person who asked and can&apos;t have written a commit in the pull request. The exception covers that exact commit only and is written on the merge.</p>
   <p>Review by someone who didn&apos;t write the change, the approvals count, tests, change tickets, code owners and blocked credentials can never be excepted.</p>
  </DocSection>

  <DocSection id="queue" kicker="05" title="Merge queue">
   <p>On a busy branch, pull requests that each pass alone can still break it together. <strong>Add to merge queue</strong> tests each pull request together with the target and everything ahead of it, up to five at once, and merges them in order. Your own branch is never changed, so approvals keep counting. A pull request that fails, conflicts or gets a new push leaves the queue with a comment, and the ones behind it are tested again without it.</p>
   <p>Your CI must run on pushes to <code>v19-queue/**</code>.</p>
  </DocSection>

  <DocSection id="when-ready" kicker="06" title="Merge when ready">
   <p>Press <strong>Merge when ready</strong> on a pull request that isn&apos;t ready yet. V19 waits for every rule (approvals in V19, change tickets, code owners, conversations and the server&apos;s checks), then merges it as you or adds it to the queue. A new push switches it off, because you switched it on for the commits you had looked at. Anything V19 can&apos;t read means wait, never merge.</p>
  </DocSection>

  <DocSection id="stacks" kicker="07" title="Stacked pull requests">
   <p>When pull requests build on each other, the list shows <em>Stack 2/3</em> and the page shows the chain. After the bottom one merges from V19, the ones above are pointed at its target and brought up to date, so each diff shows only its own change again, and no pull request is closed because its target branch went away.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
