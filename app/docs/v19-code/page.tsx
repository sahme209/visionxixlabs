import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFooterNav, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "V19 Code: repositories, pull requests and issues on your own Git server — V19 Documentation",
 description: "V19 Code puts a Forgejo or Gitea server under V19's governance: governed merges, review with suggestions, issues and boards, Actions, search across repositories and a signed change record for every pull request.",
 alternates: { canonical: "/docs/v19-code" },
};

export default function V19CodeDocsPage() {
 return <>
  <DocHeader kicker="Extend V19" title="V19 Code: your repositories, governed from commit to production."
   summary="V19 Code works with a Forgejo or Gitea server you run. The server stores the code; V19 is where your team browses it, reviews and merges pull requests, tracks issues and follows Actions runs, with one approval rule and one audit trail from commit to production." />

  <Callout variant="info" title="GitHub stays fully supported">Most teams keep their code on GitHub and use <Link href="/docs/pull-requests">Pull requests and the merge check</Link>. V19 Code is for code on your own Git server, or a standby copy of your GitHub repositories. V19 never moves a repository without you asking for it.</Callout>

  <DocSection id="connect" kicker="01" title="Connect your server">
   <p>An owner or admin opens <strong>Cockpit → Integrations → V19 Code (Forgejo)</strong>, enters the server&apos;s address and an access token (read access to repositories, plus write access if you want the merge check) and chooses <strong>Connect server</strong>. The token is checked, stored encrypted and never reaches the browser. V19 Code covers the repositories registered in your workspace. <strong>Standby copies</strong> on the same page shows each pull mirror of a GitHub repository as Up to date, Behind or Stale.</p>
   <p>Then open <Link href="/control/code">Cockpit → Code</Link>.</p>
  </DocSection>

  <DocSection id="needs-attention" kicker="02" title="Needs attention">
   <p>The Code home starts with every open pull request across your registered repositories, each in one group with a one-line reason: <strong>Ready to merge</strong>, <strong>Checks failing</strong>, <strong>Needs approval in V19</strong>, <strong>Blocked by rules</strong>, <strong>Going stale</strong> (7 days or more without activity), <strong>Waiting for checks</strong> and <strong>Drafts</strong>. A repository the server didn&apos;t answer for is named, not silently dropped. Below it are the repositories themselves and a <strong>Board across repositories</strong>.</p>
  </DocSection>

  <DocSection id="browse" kicker="03" title="Browse and edit code">
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>Each repository has a branch picker, folders and files with the last commit that touched each one, the README, a language bar and recent commits.</li>
    <li>Press <kbd>t</kbd> for <strong>Go to file</strong>, and <kbd>/</kbd> to search.</li>
    <li>A file shows with syntax highlighting, line links and <strong>Blame</strong>, which keeps each line&apos;s real author through up to 5 renames.</li>
    <li><strong>Edit</strong>, <strong>Add file</strong>, rename and <strong>Delete</strong> work in the browser. Choose <strong>Commit straight to the branch</strong> (not on protected branches, and only for roles that can apply changes) or <strong>Open a pull request</strong>. A commit whose added lines look like a secret is refused before it is made, and V19 names the line.</li>
    <li><strong>Deploy this branch with V19 Hosting</strong> opens the hosting form for that repository and branch. See <Link href="/docs/hosting">V19 Hosting</Link>.</li>
   </ul>
  </DocSection>

  <DocSection id="pull-requests" kicker="04" title="Pull requests">
   <p>Open a pull request from V19 on the compare page: it shows the commits, a risk check across every commit (a secret pushed in any commit is Critical, with a reminder to rotate it) and what merging into the target will need from your deploy rules, before the pull request exists.</p>
   <p>On a pull request, <strong>Conversation</strong> has the description, reviews and comments, the live merge checklist (review, code owners, change ticket, tests) and <strong>Merge</strong> (merge commit, squash or rebase). The side panel has a risk card that explains itself per file, an AI review summary you ask for (secrets are removed before anything is sent), approval in V19 with a written reason, and checks. <strong>Files changed</strong> has unified or split diffs, a <strong>Viewed</strong> mark per file, and line comments:</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>Hover a line and press <strong>+</strong> to comment. Comments on a line form a conversation you can reply to, resolve or reopen.</li>
    <li><strong>Suggest a change</strong> proposes new text for one line or a range of up to 100 lines. The author applies it with <strong>Apply suggestion</strong>, or several at once with <strong>Apply suggestions together</strong> in one commit. A suggestion can only be applied while the lines it was written against are unchanged.</li>
    <li>Comments, suggestions and merges done in V19 are signed with the person&apos;s name and recorded in the audit log.</li>
   </ul>
  </DocSection>

  <DocSection id="governed-merges" kicker="05" title="Governed merges">
   <p>V19 posts <code>v19/merge-check</code> on the newest commit of every open pull request on the server. Make it a required status in the server&apos;s branch protection, and a pull request can&apos;t merge into a branch that deploys to a governed environment until your deploy rules pass. One definition governs both merge and deploy.</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>An approval counts only on the exact newest commit, from someone other than the author. Dismissed or outdated approvals never count, and a later &quot;request changes&quot; blocks.</li>
    <li>An approval doesn&apos;t count from anyone who wrote or committed a commit in the pull request, whether given as a review, a code-owner approval or in V19. The checklist names whose approval didn&apos;t count. If V19 can&apos;t read every commit (more than 250, or a failed read), the merge is blocked rather than guessed.</li>
    <li><strong>Merge</strong> in V19 checks again first, requires the commit the reviewer saw and refuses conflicts. The server&apos;s own branch protection still applies.</li>
   </ul>
  </DocSection>

  <DocSection id="change-record" kicker="06" title="A signed change record for every pull request">
   <p><strong>Change record</strong> on a pull request downloads one file with its commits, every review and whether it was on the newest commit, the merge check and its reasons, code owners per file, risk flags, checks, approvals given in V19 and every V19 action on it. A <strong>Separation of duties</strong> section says who wrote the change, whose approvals counted, whose didn&apos;t and why, and who merged it.</p>
   <p><strong>Signed copy</strong> adds an Ed25519 signature. The public key is published at <code>/api/trust/change-record-key</code>, so an auditor can check a record offline, without V19. Each download is recorded in the audit log with the file&apos;s SHA-256 digest.</p>
  </DocSection>

  <DocSection id="issues" kicker="07" title="Issues and boards">
   <p>Issues have labels, assignees, milestones, filters and search. New issues offer the repository&apos;s issue templates, including issue forms. Each repository has a <strong>Board</strong> (To do, In progress, In review and Done); drag a card or use its <strong>Move to</strong> menu, which works with the keyboard and screen readers. The column is stored on the issue itself as a <code>status/…</code> label, and Done closes it, so the board reads the same on the server and in other tools. <strong>Board across repositories</strong> shows every registered repository&apos;s issues on one board.</p>
  </DocSection>

  <DocSection id="actions" kicker="08" title="Actions">
   <p>The <strong>Actions</strong> tab lists runs newest first, with filters by result, workflow and branch. A run page opens its first failed job, with the log split into steps, errors and warnings listed at the top with links to their lines, search and <strong>Raw log</strong>. Owners and admins can <strong>Run workflow</strong> on a workflow that allows it, on an existing branch with inputs; each start is in the audit log. Jobs and logs need Gitea 1.25 or Forgejo 16 or later. Re-run and cancel stay on the server for now.</p>
  </DocSection>

  <DocSection id="move-a-repository" kicker="09" title="Move a repository from GitHub">
   <p>Owners and admins can copy a GitHub repository that V19 knows into V19 Code from <Link href="/control/integrations">Cockpit → Integrations → V19 Code</Link>. Pick the repository, then:</p>
   <ul className="list-disc space-y-2 pl-5 text-zinc-300">
    <li><strong>Check readiness</strong> shows whether your server is connected, whether the name is free, the repository&apos;s size, what will be copied, which CI jobs need GitHub&apos;s macOS or Windows machines (those keep running on GitHub), its deploy rules and its secrets.</li>
    <li><strong>Rehearse</strong> copies history, every branch and tag, issues, pull requests, labels, milestones, releases and the wiki under a name ending in <code>-rehearsal-</code> and the date. V19 then checks that every GitHub branch and tag is on the copy at the same commit. Nothing on GitHub changes.</li>
    <li><strong>Move</strong> does the same under the repository&apos;s own name, and only if the copy matches. It protects the default branch (no direct pushes, <code>v19/merge-check</code> required), gives the copy the same deploy rules, and adds a push mirror so GitHub stays as a backup.</li>
   </ul>
   <p>Each step is in the audit log. In workspaces enrolled in Governance, V19 refuses both rehearsals and moves; readiness checks still work. Run a rehearsal first and check the copy before you move anything.</p>
  </DocSection>

  <DocSection id="search-insights" kicker="10" title="Search and insights">
   <p><Link href="/control/code/search">Code search</Link> covers every registered repository&apos;s default branch, plus pull requests and issues. Use words, <code>&quot;exact phrase&quot;</code>, <code>/regex/</code>, <code>repo:</code>, <code>path:</code>, <code>lang:</code> and <code>case:yes</code>. Very large repositories are searched up to their first 20,000 files, and any repository that couldn&apos;t be read fully is named on the page.</p>
   <p><strong>Insights</strong> per repository shows merges per week, the median and 90th-percentile time to merge, time to first review by someone other than the author, the share of merged pull requests that had a review, change sizes, open pull requests by age and top authors.</p>
  </DocSection>

  <DocFooterNav />
 </>;
}
