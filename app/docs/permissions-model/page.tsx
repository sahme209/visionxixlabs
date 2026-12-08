import type { Metadata } from "next";
import { Callout, DocFeedback, DocFooterNav, DocHeader, DocSection, TrustGrid, DocFigure, DocVideo } from "@/components/docs/DocPrimitives";
import { PipeFlow } from "@/components/marketing/pipeKit/PipeFlow";
import { PERMISSIONS_FLOW_STAGES } from "@/lib/marketing/permissionsFlowModel";

export const metadata: Metadata = {
  title: "Permissions model — V19 Documentation",
  description: "Workspace, GitHub, AI provider, approval, and AWS ECS permission boundaries in V19.",
};

export default function PermissionsModelPage() {
  return (
    <>
      <DocHeader
        kicker="Trust · Permissions"
        title="Each capability has its own authority boundary."
        summary="Signing in, reading a repository, proposing a write, approving it, and deploying are separate permissions. V19 does not treat one successful connection as authority for everything else."
      />

      <Callout title="Preview workflow reference">
        Running an approved action yourself, as the person who requested it, is still a preview and is not turned on in production yet, so your app may not show an Execute button. An approval on its own does not mean the action ran.
      </Callout>

      <Callout variant="safe" title="Fail closed">
        Desktop APIs resolve a bearer-token desktop session. GitHub tokens are tenant- and repository-scoped. AI requires both available credit and explicit workspace provider policy. Write permissions and approval requirements depend on the supported workflow. Review the action’s required capabilities and approval state before execution.
      </Callout>

      <section aria-labelledby="permissions-flow" className="my-10">
        <h2 id="permissions-flow" className="text-xl font-medium text-zinc-100">The boundaries a request crosses</h2>
        <p className="mt-2 text-[15px] leading-7 text-zinc-400">Each stage is its own permission. Passing one never grants the next.</p>
        <div className="mt-6"><PipeFlow stages={PERMISSIONS_FLOW_STAGES} label="The boundaries a request crosses" /></div>
      </section>

      <DocFigure src="/docs/cockpit/members.webp" alt="The Members page in the V19 cockpit" caption="Members and roles in the cockpit, shown for a new sample workspace." width={1600} height={1000} />
      <DocSection id="roles" title="Workspace roles" kicker="01">
        <p>Workspace membership establishes the tenant boundary. Each supported action checks its required capability at the server; approval authority is distinct from permission to execute.</p>
      </DocSection>

      <DocSection id="role-templates" title="Role templates" kicker="01b">
        <p>On <strong>Members</strong> (and under <strong>Settings → Permissions</strong> in the desktop app) four templates describe the jobs people do in a release process. Each one is a built-in role, so a template never adds power the server doesn&apos;t already check, and every role is free.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><strong>Auditor</strong> uses the Read-Only role: sees environments, releases, checks and history, reads repositories, reads and downloads the audit log, and downloads the regulator evidence pack and change report. It cannot approve, deploy, or change code, policy, members or connections.</li>
          <li><strong>Approver</strong> uses the Security Reviewer role: approves or rejects agent actions, approves deployments for environments whose approver group includes them, and reads and downloads the audit log. It cannot start deployments or change code. Add approvers to each environment&apos;s approver group under Governance.</li>
          <li><strong>Operator</strong> uses the Operator role: starts deployments that pass the environment&apos;s gates, creates branches and opens pull requests, and approves deployments only when named in an approver group. It cannot use the emergency production bypass or change policy, members, connections or billing.</li>
          <li><strong>Admin</strong> uses the Admin role: everything an operator can do, plus policy, environments, approval rules, members, connections, billing and the audited emergency production bypass. Only the owner can transfer ownership.</li>
        </ul>
        <p>Choose <strong>Invite as</strong> on a template to open the invite form with its role selected. The member list shows each role with its template, for example Read-Only (Auditor). To narrow a role further, use a custom role.</p>
      </DocSection>

      <DocSection id="github" title="GitHub repository scope" kicker="02">
        <p>The GitHub App installation determines which repositories are available. For a repository action, the service mints a short-lived token scoped to the selected repository rather than reusing a broad user token.</p>
      </DocSection>

      <DocSection id="agent" title="Agent authority" kicker="03">
        <p>The decision loop may execute registered low-risk reads. Medium- and high-risk tools create proposals. In the separate-execution preview, an authorized independent reviewer records the decision, then the original requester uses Execute when the action is supported and current checks pass. An approval record is not evidence that a provider action ran.</p>
      </DocSection>

      <DocSection id="build-mode" title="Build mode: build freely in dev, ship governed" kicker="03b">
        <p>In the desktop Agent, Build is the default mode. The Agent answers any question like a general assistant, reads your repositories and can take text files you attach. When you ask for a change, it creates its own branch named <code>v19/…</code>, commits there and opens a pull request straight away, without an approval each time. Each of these writes is recorded with its result and appears in the audit log.</p>
        <p>Answers stream in as the Agent writes them. Once it starts writing files, the chat moves to a column on the left and the main area becomes a build workspace, like an IDE: the branch and pull request at the top, a tree of every file it changed, and each file&apos;s code or line-by-line changes. Files appear there one by one as each write lands, and the newest one opens automatically until you pick another. Hide the workspace with the button in its top-right corner and bring it back with <strong>Show build workspace</strong>. A long task doesn&apos;t stop just because one request used its step budget: in Build mode the app sends &ldquo;continue&rdquo; for you, up to five times in a row, and you can press Stop at any point. After committing, the Agent reads the CI checks on its v19/ branch; when a test fails it reads the failure and the files involved, commits a fix to the same branch and checks again. It only says tests pass after it has seen them pass. Every write also appears in the chat as a card (Created branch, Edited <em>file</em> +12 −3, Opened pull request); choose a file in a card to open its changes in the workspace.</p>
        <p>Some things still stop for a person, even in Build mode: committing to any other branch, changing CI/CD or repository automation files (for example anything under <code>.github/</code>), merging (the Agent has no merge tool, so your repository&apos;s pull-request rules decide), deploying, creating environments or deployment targets, connecting an identity provider and anything aimed at production. Only members whose role may write to GitHub (owners, admins and operators) get Build mode writes.</p>
        <p>An owner or admin controls it in V19 Control → AI agents: <strong>Set up for building</strong> turns the Agent on with read tools, branch, commit and pull-request tools and Build mode in one click, and the <strong>Build mode</strong> switch turns it off so every write becomes a proposal again. The same page chooses which leading models people can pick (Anthropic, OpenAI, Google and xAI), paid from workspace credits or the workspace&apos;s own provider key.</p>
      </DocSection>

      <DocSection id="background-goals" title="Background goals: the Agent keeps working after you leave" kicker="03c">
        <p>When an owner or admin switches on <strong>Let the Agent keep working in the background</strong> (V19 Control → AI agents; off by default), a person in Build mode can ask the Agent to keep working toward a goal after the chat ends, for example &ldquo;get the failing tests on this branch green and open a pull request&rdquo;. The goal runs in short legs of at most six steps, as that person, and before every leg V19 reads again their membership, role, the Agent switch, Build mode and the background goals switch. If any of them changed, the leg doesn&apos;t run.</p>
        <p>A goal only does Build mode&apos;s branch work: its own <code>v19/</code> branch, commits there and a pull request. It never merges and never deploys; it stops and hands that step to the person. A CI/CD file or any other change becomes a proposal the goal waits on. Each person can have one open goal and a workspace three, for 2 hours by default and 8 at most. Every write is in the audit log marked as done in the background, and the person gets one email when the goal ends or needs them. When the Agent says a goal is done, that is its own claim: V19 does not check it, so read the pull request and its checks before merging.</p>
      </DocSection>

      <DocSection id="aws" title="AWS ECS authority" kicker="04">
        <p>V19 dispatches the tenant workflow; GitHub Actions OIDC assumes the environment&apos;s configured AWS role. AWS permissions therefore remain constrained by both the GitHub trust subject and the role policy.</p>
      </DocSection>

      <DocSection id="custom-roles" title="Custom roles" kicker="05">
        <p>Under <strong>Members</strong>, owners and admins can define custom roles. A custom role takes a member&apos;s built-in role and removes capabilities from it, for example an operator who can deploy but cannot use the emergency production bypass. It never adds a capability the built-in role lacks. Custom roles apply to operators, security reviewers, finance viewers and read-only members; owners and admins keep their full role.</p>
        <DocFigure src="/docs/cockpit/custom-roles.webp" alt="The Custom roles section on the Members page with two roles and the new-role form" caption="Custom roles on Members for a sample workspace: one role that removes agent approval and the emergency bypass, a read-only auditor role, and the form for a new role." width={1600} height={1000} />
        <p>The desktop app&apos;s requests are checked against the reduced set on every call. If a member&apos;s custom role cannot be read, the request is refused rather than allowed. Deleting a custom role returns its members to their built-in role. Creating, changing, deleting and assigning custom roles are recorded in the audit log. A workspace can have up to 25 custom roles.</p>
        <p>Viewers (read-only members and finance viewers) see the same screens, but the controls their role can&apos;t use are turned off with the reason beside them, for example &ldquo;Viewers can&apos;t start deployments&rdquo; on Deploy, &ldquo;Viewers can&apos;t plan releases&rdquo; on Plan a release and on Home&apos;s Ship a change and Roll back plans (whose deploy and rollback steps also need deploy rights), and &ldquo;Viewers can&apos;t create runbook drafts&rdquo; on Runbooks. The server refuses those actions for them too.</p>
      </DocSection>
      <DocSection id="privileged-access" title="Just-in-time privileged access" kicker="06">
        <p>Nobody needs standing admin rights. Under <strong>Privileged access</strong> in the cockpit, or <strong>Settings → Privileged access</strong> in the desktop app, a member asks for a higher built-in role (operator, security reviewer, finance viewer, or admin if the workspace allows it) for a limited time, with a reason and, if the workspace requires it, a ticket or change reference. Another owner or admin approves or denies it. Nobody can approve their own request, only an owner can approve admin access, and a request nobody decides lapses after 24 hours.</p>
        <p>An approved role applies to that person&apos;s cockpit and desktop sessions from their next request until it ends, and it ends on its own: V19 reads the active grant on every request rather than changing the membership, so there is no clean-up job to miss and a failed lookup means no elevation. The person can end it early and any owner or admin can revoke it. API keys never inherit an elevation and can&apos;t ask for one. In the desktop app, a custom role still removes its capabilities while the higher role is active.</p>
        <p>If the policy allows break-glass, someone can start access at once without an approver for at most 60 minutes, for an incident. It is announced to webhooks (<code>access.break_glass</code>) and stays flagged <em>Needs review</em> until another owner or admin records what they checked. Every request, decision, early end, revocation, review and policy change is in the audit log, and <code>GET /api/v1/privileged-access</code> gives auditors the full history with an <code>audit:read</code> key.</p>
        <DocVideo src="/docs/whats-new/2026-12-05/cockpit-access.mp4" poster="/docs/whats-new/2026-12-05/cockpit-access-poster.webp" label="Approving a time-limited admin request in the cockpit" caption="An owner approves a 60-minute admin request with a note; it becomes active with its time left, and a break-glass use from the night before waits for review. Sample data." />
        <DocFigure src="/docs/whats-new/2026-12-05/desktop-privileged-access.webp" width={1600} height={1444} alt="Privileged access in desktop Settings" caption="The same requests, break-glass review and policy in desktop Settings → Team & security → Privileged access." />
      </DocSection>
      <DocSection id="access-reviews" title="Access reviews" kicker="07">
        <p>An access review certifies who still needs access. An owner or admin starts one on the same page; V19 lists every member with their role, custom role, when they got it and when they last did something (an audit event or a desktop check-in; browsing the cockpit isn&apos;t recorded), and recommends keep, revoke or investigate. Reviewers keep, remove or change each person. Nobody reviews their own access, only an owner decides about an owner, and removing or changing access needs a short note.</p>
        <p>Nothing changes until the review is completed. Completing applies every removal and role change in one step, refuses if it would leave the workspace without an owner, revokes API keys made by people who were removed, and ends any time-limited access they held. The result is a certification report in JSON and CSV listing each person, the recommendation, the decision, who decided and what was applied. Its SHA-256 digest is signed with V19&apos;s published key (audience <code>v19:access-review</code>), so an auditor can check it wasn&apos;t edited using only the report and the public keys at the issuer&apos;s <code>/jwks</code>. This is evidence for your own review process; it is not a certification of V19 by an outside auditor.</p>
        <p>To make reviews recurring, an owner or admin turns on a schedule under Recurring reviews: every month, every quarter, twice a year or every year, with the number of days reviewers get (3 to 60, and always before the next review would open) and when access counts as unused. V19 opens each review on its own at 14:00 UTC on the first day of the period, with the same snapshot, rules and signed report as one started by hand, and marks it as scheduled. If the previous review is still open, V19 doesn&apos;t stack a second one; it records the skip in the audit log. If opening fails, it tries again every hour for a day, then waits for the next period. A review still open after its due date gets one reminder: an email to owners and admins, an <code>access.review_overdue</code> webhook and an audit entry. Every review that opens also sends <code>access.review_started</code>.</p>
        <DocFigure src="/docs/whats-new/2026-12-05/cockpit-access-review-schedule.webp" alt="Recurring reviews turned on in Privileged access, every quarter" caption="Recurring reviews in the cockpit for the Northwind Bank sample workspace: every quarter, 14 days to finish." width={1600} height={1000} />
      </DocSection>
      <DocSection id="trust" title="Trust questions">
        <TrustGrid items={[
          { question: "Does sign-in grant GitHub write?", answer: "No. GitHub installation, repository scope, role checks, and approval are separate." },
          { question: "Can the model approve itself?", answer: "No. The model may recommend a decision; an authorized independent human reviewer must record approval." },
          { question: "Is AI on by default?", answer: "No. Workspace provider policy is opt-in and fails closed." },
          { question: "Does V19 store an AWS access key?", answer: "Not for the released ECS path. The tenant workflow uses OIDC." },
          { question: "Can risk be lowered by context?", answer: "No. Context can only escalate a tool's baseline risk." },
          { question: "Are identity providers active after configuration?", answer: "No. They remain pending until a real identity flow is implemented and verified." },
        ]} />
      </DocSection>

      <DocFooterNav />
      <DocFeedback />
    </>
  );
}
