import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocHeader, DocSection, DocVideo } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "What's new, explained — V19 Documentation",
 description: "Each V19 change with what it does, who can use it, where to find it, and screenshots or short clips. Newest first.",
 alternates: { canonical: "/docs/whats-new" },
};

const M = "/docs/whats-new/2026-12-05";

function Item({ title, where, children }: { title: string; where: string; children: React.ReactNode }) {
 return (
  <div className="border-t border-white/8 pt-5">
   <h3 className="text-base font-medium text-zinc-100">{title}</h3>
   <p className="mt-1 text-xs text-zinc-500">{where}</p>
   <div className="mt-3 space-y-3 text-sm leading-relaxed text-zinc-300">{children}</div>
  </div>
 );
}

export default function WhatsNewDocsPage() {
 return <>
  <DocHeader kicker="Start here" title="What's new, explained."
   summary="Every change V19 ships, with what it does, who can use it and where to find it, and a screenshot or short clip when seeing it helps. The short release list lives in the changelog; this page explains each item and links to its full guide." />
  <Callout variant="info" title="About the pictures">Screens show V19&apos;s own sample company, Northwind Bank, and its sample people (Alex Rivera, Priya Shah, Sam Okafor, Jordan Lee). Clips have no sound and start when you press play. Trust Center and status pages show V19&apos;s real published data.</Callout>

  <DocSection id="2026-12-05-night" kicker="December 5, 2026 · late evening" title="Run the plan, recurring access reviews and honest pipeline numbers">
   <Item title="Run the plan takes a plan through every step" where="Desktop → Home · members who can deploy">
    <p>After <strong>Create plan</strong>, <strong>Run the plan</strong> goes through the steps in order by itself: change request, checks, approval request, deploy and watch. It stops wherever a person is needed: while approval is pending it shows &quot;Waiting for approvers&quot; and checks again every 15 seconds, deploying once approved; it waits for a closed change window; it stops on any refusal with <strong>Run the plan again</strong>; and a rollback always waits for a person to confirm. <strong>Stop</strong> halts it at any time. The checks result now gives the risk reasons and says when build provenance was verified (SLSA or a signed attestation). Closing a plan that is still working asks first, and anything already started stays in Deployments.</p>
    <DocVideo src={`${M}/desktop-home-run-plan.mp4`} poster={`${M}/desktop-home-run-plan-poster.webp`} label="Run the plan: the change request and checks finish, then the plan waits for approvers" caption="Alex Rivera presses Run the plan. The change request is saved, the checks pass with low risk and verified SLSA provenance, and the plan waits for an approver." />
    <DocFigure src={`${M}/desktop-home-run-plan.webp`} width={1600} height={653} alt="Ship plan running, waiting for approvers with a Stop button" caption="Waiting for approvers. V19 checks every 15 seconds and deploys once approved, unless you press Stop." />
   </Item>
   <Item title="Deploy in window opens the right environment" where="Desktop → Deployments → Scheduled">
    <p><strong>Deploy in window</strong> now opens Deploy with the change request&apos;s environment selected and the request linked, with a short note naming both (or saying the environment isn&apos;t one of yours, so you pick one). Nothing is dispatched: checking readiness and dispatching stay with you. The <strong>Submitted</strong> summary card opens Change requests already filtered to Submitted.</p>
    <DocFigure src={`${M}/desktop-deploy-in-window.webp`} width={1600} height={1000} alt="Deploy with Production selected and a note linking the checkout fix change request" caption="Deploy opened from the checkout fix's window: Production is selected and the change request is linked. Clear removes the link." />
   </Item>
   <Item title="Access reviews on a schedule" where="Cockpit → Control → Privileged access → Access reviews · owners and admins">
    <p><strong>Recurring reviews</strong> opens an access review on its own every month, quarter, half year or year, at 14:00 UTC on the first day of the period, with the same member snapshot, rules and signed report as one you start by hand. You set how many days each review has (3 to 60) and when unused access is flagged. If the last review is still open, V19 waits rather than opening a second one, and records that in the audit log. When a review runs past its due date, owners and admins get one email, and the new <code>access.review_started</code> and <code>access.review_overdue</code> webhooks fire. The desktop app shows the schedule and last run, with a link to change it in the cockpit. See <Link href="/docs/permissions-model">Permissions model</Link>.</p>
    <DocFigure src={`${M}/cockpit-access-review-schedule.webp`} width={1600} height={1000} alt="Recurring reviews turned on, every quarter, next review 2027-01-01" caption="Every quarter: the next review opens 2027-01-01 and is due 14 days later." />
   </Item>
   <Item title="AI calls read the same in the app and the cockpit" where="Desktop → Settings → AI calls and Cockpit → AI &amp; Agents → AI call log">
    <p>The desktop AI call log now matches the cockpit: four summary cards (calls, succeeded, errors and timeouts, paused calls), a <strong>By feature</strong> table with each feature&apos;s health (Healthy, Recovering or Paused after errors), success, typical and slow time and tokens, and the latest 25 calls with the reason for any failure. Both use the same words, and a feature with no calls says &quot;No calls&quot; instead of 0%.</p>
    <DocFigure src={`${M}/desktop-ai-calls.webp`} width={1600} height={1000} alt="Desktop Settings AI calls with summary cards, the By feature table and recent calls" caption="Sample AI calls for Northwind Bank: six calls, one timed out on incident triage." />
   </Item>
   <Item title="Pipeline speed names the real cause of runner waits" where="Desktop → Deployments → Runs → Speed and Cockpit → Control → Runs">
    <p>When jobs wait for a runner, V19 now counts how many of the repository&apos;s own jobs were already running halfway through each wait (macOS counted separately). With a median of 10 or more (3 on macOS) it says your own jobs fill the account&apos;s limit and names the workflows using the most runner time; otherwise it says the queue is likely other repositories on the account or GitHub&apos;s shared pool. Per-day figures now use the span the measured runs actually cover: under a day, the card gives the total for those hours instead of scaling it up.</p>
    <DocFigure src={`${M}/desktop-speed-runner-wait.webp`} width={1600} height={1000} alt="What to fix with a runner wait explained by the repository's own running jobs" caption="Sample numbers: while ubuntu-latest jobs waited, a median of 17 of the repository's own jobs were already running." />
   </Item>
   <Item title="V19 Code: approvals from contributors don't count on protected merges" where="V19 Code → pull requests to protected branches">
    <p>A protected merge no longer counts an approval from anyone who wrote or committed a commit in the pull request, whether given as a review, a code-owner approval or in V19. The waiting panel names whose approval didn&apos;t count; if V19 can&apos;t read the full list of contributors (over 250 commits, or a failed read) the merge is blocked rather than guessed. The signed change record (version 2) adds a separation-of-duties section and an Ed25519 signature: <strong>Signed copy</strong> downloads it, the public key is at <code>/api/trust/change-record-key</code>, and a small script checks a record offline.</p>
   </Item>
   <Item title="Calmer warnings, clearer main actions" where="Desktop, cockpit, Trust Center and status">
    <p>The last orange is gone from the cockpit (tab underline, focus rings, charts), and a test now stops orange or amber glare from coming back. Warning sentences read in normal text with a small coloured dot. In Batches, a failed read is a calm row that says <strong>Couldn&apos;t check</strong> with <strong>Try again</strong>. The Trust Center leads with <strong>Download review pack</strong>, beside One-page summary and Answer a questionnaire, and /status shows its last check in UTC with a <strong>Get incident updates</strong> button.</p>
    <DocFigure src={`${M}/desktop-batches-try-again.webp`} width={1600} height={1000} alt="Batches showing Couldn't check automation history with Try again" caption="Batches when automation history can't be read: a neutral row with a dot and Try again." />
    <DocFigure src={`${M}/web-trust-hero-actions.webp`} width={1600} height={606} alt="Trust Center hero with Download review pack, One-page summary and Answer a questionnaire" caption="The Trust Center's main action, with what the ZIP contains and that it is self-assessed." />
   </Item>
  </DocSection>

  <DocSection id="2026-12-05-evening" kicker="December 5, 2026 · evening release (desktop 0.1.37)" title="Plans that run, change requests in Tickets, App control and cleaner screens">
   <Item title="Home → Create a plan runs real steps" where="Desktop → Home · members who can deploy">
    <p>Type a goal such as &quot;Ship the checkout fix to production from main&quot; and choose <strong>Create plan</strong>. For <strong>Ship a change</strong> or <strong>Roll back</strong>, V19 builds the steps from the goal (repository and environment from the chips or the goal; a named version becomes a tag, otherwise main) and nothing runs until you press a step. Each step calls the same server routes as Deployments: record a change request (staging and production only), run deployment checks, get approval when the policy needs it, deploy (off until checks pass and approval is clear; a closed window waits for it to open), watch the run, and hand off to the Agent. Viewers see the plan with the run steps turned off.</p>
    <DocVideo src={`${M}/desktop-home-plan.mp4`} poster={`${M}/desktop-home-plan-poster.webp`} label="Home Create a plan: saving the change request, running checks and requesting approval" caption="Alex Rivera plans the checkout fix for production, then presses Save change request, Run checks and Request approval in turn." />
    <DocFigure src={`${M}/desktop-home-plan.webp`} width={1600} height={596} alt="Ship plan with the change request and checks done and approval waiting" caption="2 of 6 done: the change request is saved, commit 9b3e5d1 passes the checks with low risk, and approval is waiting (0 of 1)." />
   </Item>
   <Item title="Planning a release moves to Tickets; Deployments gains Scheduled" where="Desktop → Tickets → Change requests and Deployments → Scheduled">
    <p><strong>Plan a release</strong> and saved releases now live under <strong>Tickets → Change requests</strong>, because a release plan is a change being raised. Saved-release links, ⌘K and Needs you open it there. Deployments now has <strong>Deploy</strong>, <strong>Runs</strong> and <strong>Scheduled</strong>: Scheduled lists submitted change requests whose window hasn&apos;t ended, soonest first, with each one&apos;s readiness. <strong>Deploy in window</strong> is on only while the window is open.</p>
    <DocFigure src={`${M}/desktop-change-requests.webp`} width={1600} height={1000} alt="Tickets Change requests with three releases and the selected release's details" caption="Three Northwind Bank releases: two submitted for production and one draft for staging." />
    <DocFigure src={`${M}/desktop-scheduled.webp`} width={1600} height={1000} alt="Deployments Scheduled tab with one release in its window and one waiting" caption="The checkout fix's window is open, so Deploy in window is available. The ledger batch opens in 20 hours and still needs a second approver." />
   </Item>
   <Item title="The ☰ menu no longer repeats the tabs" where="Desktop → ☰ (top left)">
    <p>The menu now holds your workspace and role, <strong>Workspace admin</strong> shortcuts that open the exact Settings section (Team &amp; permissions, Environments, Approval checks, Privileged access, Audit, API keys, Integrations, Plan &amp; usage), <strong>In the web cockpit</strong> links for pages that live only in the browser (Governance, Insights, Services, Hosting, Import pipelines, Trust tools), and Help. Live rollouts moved to <strong>Deployments → Runs → Live rollouts</strong>; Settings → Worktrees was removed because Repositories already manages workspaces; Prefect, Dagster and Argo Workflows moved to Apps &amp; Skills.</p>
    <DocFigure src={`${M}/desktop-menu.webp`} width={1600} height={1000} alt="The desktop navigation menu with workspace admin and web cockpit sections" caption="The ☰ menu for Alex Rivera, an owner. Cockpit links open in the browser." />
   </Item>
   <Item title="Settings: clearer Profile, Identity, Permissions and failed checks" where="Desktop → Settings · everyone; Permissions tabs for owners and admins">
    <p><strong>Profile</strong> shows who is signed in: name, email, role, workspace and its ID, and how you signed in. Empty values say &quot;Not set on your account&quot;. <strong>Identity</strong> shows each company sign-in provider as Active, Setup not finished, Needs attention or Revoked, with its domains and MFA rules. <strong>Permissions</strong> is split into <strong>People</strong> and <strong>Roles and what they allow</strong>. When Environments, Plan &amp; usage or the member list can&apos;t be read, the card says it couldn&apos;t check and offers <strong>Try again</strong> in place, instead of an empty value.</p>
    <DocFigure src={`${M}/desktop-settings-profile.webp`} width={1600} height={1000} alt="Settings Profile showing Alex Rivera signed in as Owner of Northwind Bank" caption="Profile: who is signed in on this computer. The name and email come from the V19 account." />
    <DocFigure src={`${M}/desktop-settings-roles.webp`} width={1600} height={1000} alt="Settings Permissions on the Roles and what they allow tab" caption="Roles and what they allow: the role templates and what each one can do, on their own tab." />
    <p>Full guide: <Link href="/docs/settings#desktop-settings-window">desktop Settings window</Link>.</p>
   </Item>
   <Item title="The Agent can use the app, and you can teach it a task" where="Desktop → Agent · App control is set by owners and admins in Control → AI agents">
    <p>With <strong>App control</strong> on, the Agent can carry out a task in the app itself: it opens views, clicks, types and chooses options on the screen, with a visible cursor and a bar naming each step and a <strong>Stop</strong> button (Esc also stops). Admins choose <strong>Off</strong> (the default), <strong>Ask before each run</strong> or <strong>Run with a Stop button</strong>; the server checks the setting before every run. The Agent never presses approve or reject, sign-in, delete, members, keys, billing, governance or Agent settings and never types into password fields, so anything it starts for staging or production still waits for a person&apos;s approval. Each run is recorded in the audit log as completed, stopped, failed or declined.</p>
    <DocFigure src={`${M}/cockpit-ai-agents-app-control.webp`} width={1420} height={1180} alt="Cockpit AI agents configuration with the App control setting" caption="Control → AI agents → Configuration. App control starts Off." />
    <DocFigure src={`${M}/desktop-agent-app-control-ask.webp`} width={760} height={538} alt="Ask-first card listing four steps for a staging deploy" caption="Ask before each run: the Agent lists its steps and waits for Let V19 do it." />
    <DocFigure src={`${M}/desktop-agent-app-control-bar.webp`} width={1140} height={140} alt="The V19 is using the app bar with a Stop button" caption="While it works, the bar names the current step. Stop or Esc ends the run." />
    <p><strong>Teach a task</strong> (Details → Playbooks) records you doing a task once (up to 12 steps) and saves it by name, so the Agent can run it again. <strong>Edit</strong> renames a playbook, reorders or removes steps and changes typed text. Write a name in braces, such as <code>{"{Version}"}</code>, where the value changes each run: the Agent fills it from your request or asks you. Only the person who taught a playbook, or an owner or admin, can edit or remove it, and every edit is audited.</p>
    <DocFigure src={`${M}/desktop-agent-playbooks.webp`} width={638} height={660} alt="Playbooks list with a saved playbook that asks for values" caption="A saved playbook shows which values it asks for, with Run, Edit and Remove." />
    <DocFigure src={`${M}/desktop-agent-playbook-edit.webp`} width={638} height={1030} alt="Playbook editor with steps using Version and Environment placeholders" caption="Editing: steps 3 and 4 use {Version} and {Environment}, filled in at each run." />
   </Item>
   <Item title="Agent chat in one column; no amber glare; clear main buttons" where="Desktop and cockpit">
    <p>The Agent&apos;s conversation and message box now share one column, with Details as its own full-height column on the right. If your V19 server doesn&apos;t offer playbooks yet, Playbooks says so plainly instead of showing an error code. Across the desktop app and cockpit, amber-tinted banners and glows are replaced by a neutral card with a small colour dot, and main actions such as <strong>Dispatch workflow</strong>, Approve and Save use one bright primary button.</p>
    <DocFigure src={`${M}/desktop-agent-one-column.webp`} width={1600} height={867} alt="Agent conversation with the message box directly under the chat and Details on the right" caption="The message box sits under the conversation; sources and evidence stay in Details." />
    <DocFigure src={`${M}/desktop-batches-neutral.webp`} width={1600} height={1000} alt="Batches with a neutral notice and a small amber dot" caption="Batches when Airflow can't be checked: a neutral notice with a dot, not a tinted banner." />
   </Item>
   <Item title="Cockpit pages split into tabs" where="Cockpit → Control">
    <p><strong>Overview</strong> leads with your next action. <strong>Privileged access</strong> has Your access, Requests (with a waiting count), History, Policy and Access reviews. <strong>Governance</strong> has Approvals, Approvers, Environment rules and Policy as code; <strong>Members</strong> has People and Roles. <strong>Audit &amp; security</strong> opens on Activity, with Streams &amp; retention, Desktop sessions and Data &amp; documents behind tabs. Links to a heading open the tab that holds it. Branch deploy rules for production now lock &quot;merged pull request&quot; and &quot;passing tests&quot; on, and the AI call log reads OK, Failed, Timed out or Paused.</p>
    <DocFigure src={`${M}/cockpit-governance-tabs.webp`} width={1600} height={1000} alt="Cockpit Governance on the Approvals tab" caption="Governance: summary cards, then Approvals, Approvers, Environment rules and Policy as code." />
    <DocFigure src={`${M}/cockpit-privileged-access-tabs.webp`} width={1600} height={1000} alt="Cockpit Privileged access with its five tabs" caption="Privileged access on its own tabs instead of one long page." />
    <DocFigure src={`${M}/cockpit-audit-security-tabs.webp`} width={1600} height={1000} alt="Cockpit Audit and security opening on Activity" caption="Audit and security opens on the audit records." />
   </Item>
   <Item title="V19 Hosting: gradual rollouts" where="Cockpit → Hosting → app → Scaling and Deployments · deploy rights">
    <p>Each environment can roll out a new version in up to 4 traffic steps (for example 10% → 50% → 100%), each lasting set minutes or until someone presses Next step. The Deployments tab compares the live and new versions&apos; requests, server errors and p95 side by side, with Promote to 100%, Next step and Roll back. With automatic rollback on, V19 rolls back on a failing health check or clearly worse errors or latency, records why and sends an alert. Also in the API (<code>/api/v1/hosting/apps/{"{app}"}/canary</code>), the SDKs and <code>vxl host canary</code>. See <Link href="/docs/releaseops">ReleaseOps</Link>.</p>
   </Item>
   <Item title="Status: the full Statuspage v2 API and a 90-day history file" where="visionxixlabs.com/status · public">
    <p>Besides summary and status, V19 now serves the components, unresolved incidents, incidents and scheduled-maintenance lists in the Statuspage v2 format, and <code>/status/history.csv</code> has 90 daily rows for a spreadsheet. The Trust Center profile gained an availability section that links to them and says plainly that there is no uptime SLA.</p>
    <DocFigure src={`${M}/web-status-feeds.webp`} width={1600} height={307} alt="Status page feeds list" caption="The feeds and files listed on the status page." />
    <p>Details: <Link href="/docs/status-notifications#feeds">status feeds</Link> and <Link href="/docs/trust-center">Trust Center</Link>.</p>
   </Item>
   <Item title="A one-page auditor brief for each regulation" where="visionxixlabs.com/change-safety/&lt;regulation&gt;/brief · public">
    <p>SOX, PCI DSS, HIPAA, DORA and SOC 2 each have a printable one-page brief: who the regulation applies to and what it asks of change management (with citations), the seven change controls with what V19 does and the evidence in the pack, where V19 stops, and sources printed as full addresses. It uses the same data as the regulation page and says it is V19&apos;s mapping, not legal advice, and that it doesn&apos;t make you compliant. Use <strong>Print or save as PDF</strong>.</p>
    <DocFigure src={`${M}/web-auditor-brief.webp`} width={1600} height={1636} alt="The SOX auditor brief page" caption="The SOX brief, ready to print or save as a PDF." />
   </Item>
  </DocSection>

  <DocSection id="2026-12-05-later" kicker="December 5, 2026 · later the same day" title="Settings, repositories, the Agent and pipelines">
   <Item title="Settings opens as a window over your work" where="Desktop → Settings · everyone">
    <p>Settings now opens over the page you were on instead of replacing it. Search and every section sit in a left column; the X, Escape or a click outside takes you straight back. API keys list active keys first, with how many of the 20 allowed are in use, a permission count, last use and an expiry that turns amber inside a week; <strong>New key</strong> offers presets for a coding agent, a CI pipeline or a SIEM export, and <strong>Revoke</strong> asks once before ending a key. Owners and admins can <strong>Resend</strong> a pending invitation from Settings → Permissions, which sends a fresh 7-day link for the same role.</p>
    <DocVideo src={`${M}/desktop-settings-window.mp4`} poster={`${M}/desktop-settings-window-poster.webp`} label="Desktop Settings window: API keys, resending an invitation, Escape to return" caption="Settings opens over Home, shows API keys, then Permissions, where Alex resends Jordan Lee's invitation. Escape returns to Home." />
    <p>Integrations is split into Apps &amp; chat, Release signals and Cloud accounts. If V19 can&apos;t reach the service to check a connection, each card says <strong>Couldn&apos;t check</strong> with one <strong>Try again</strong>, rather than a false &quot;Not connected&quot;.</p>
    <DocFigure src={`${M}/desktop-integr.webp`} width={1440} height={900} alt="Integrations showing Couldn't check on each card and a single Try again banner" caption="The honest state when the check itself fails: nothing is shown as connected or disconnected until V19 knows." />
    <p>Full guide: <Link href="/docs/settings#desktop-settings-window">Find your way around the desktop Settings window</Link>.</p>
   </Item>
   <Item title="Repositories shows real runs, pull requests and protection from GitHub" where="Desktop → Repositories · members who can read GitHub">
    <p>Each GitHub repository now shows its latest workflow run and total run count, open pull requests and default-branch protection, read live through your workspace&apos;s V19 GitHub App with a token for that one repository. Results are reused for up to a minute. When GitHub can&apos;t provide something, for example because the app can&apos;t see the repository, the cell says <strong>Unavailable</strong> and a note above the table explains why and how to fix it. It never shows 0 or &quot;none&quot; for something it couldn&apos;t read. Inspect opens the details for one repository.</p>
    <DocFigure src={`${M}/desktop-repos.webp`} width={1600} height={1000} alt="Desktop Repositories with live workflow, protection and pull request columns, and one repository marked Unavailable with a fix" caption="Four Northwind Bank repositories. risk-models is Unavailable because the V19 GitHub App can't see it; the note says how to give it access." />
    <DocFigure src={`${M}/desktop-repos-inspect.webp`} width={1440} height={900} alt="Repository details for northwind-bank/payments-api" caption="Inspect: protection, open pull requests, the last workflow, its commit and when it was read." />
   </Item>
   <Item title="Agent sources, evidence and AI usage move to a Details panel" where="Desktop → Agent">
    <p>Web sources, the evidence the Agent used and the latest AI usage receipt now sit in a <strong>Details</strong> panel beside the conversation, so you read answers without scrolling past them. Wide windows (1280 pixels and up) show it next to the chat; narrower windows open it over the chat and start with it closed. Hide it with its close button and bring it back with <strong>Details</strong>; the app remembers your choice.</p>
    <DocFigure src={`${M}/desktop-agent-details.webp`} width={1600} height={922} alt="Agent answer with the Details panel listing web sources and a repository file it read" caption="The answer reads on its own; Details lists the three web sources found, the page read and the repository file checked." />
   </Item>
   <Item title="Pipeline speed tells you what to fix" where="Cockpit → Control → Runs and desktop → Deployments → Runs → Speed">
    <p>The Pipeline speed card adds <strong>What to fix</strong>. V19 reads up to 8 of a repository&apos;s busiest workflow files and lists a change only when the measured runs show a cost: stop replaced runs (no <code>concurrency</code> group and replaced runs still ran), cache dependencies (installs took a median of a minute or more with no cache), build each commit once (the same commit built for a push and a pull request), and slow runner start (a GitHub-hosted runner label whose jobs waited a median of 5 minutes or more). Each item shows what was measured, the fix, the YAML and a link to the file. V19 doesn&apos;t change your workflow files for you.</p>
    <DocFigure src={`${M}/desktop-speed-fix.webp`} width={1440} height={900} alt="Pipeline speed What to fix list with Cache dependencies and Slow runner start" caption="Sample numbers for northwind-bank/payments-api: a missing npm cache and a slow runner start, each with the measurement behind it." />
   </Item>
   <Item title="Check for updates always answers" where="Desktop → app menu → Check for Updates…, or Settings">
    <p>Every check you start now ends with one of three results: you&apos;re up to date (with the version and the time checked), an update ready to install, or the reason it couldn&apos;t check. It works from the sign-in and loading screens too.</p>
   </Item>
   <Item title="SCIM provisioning health and webhooks" where="Cockpit → Settings → Security · owners and admins">
    <p>Settings → Security shows whether directory provisioning needs attention: no working SCIM key, the longest-lasting SCIM key expiring within 14 days, or an identity provider that has never connected. It also shows when the provider last connected, active and removed counts, and the last six directory changes. New webhooks <code>identity.scim_provisioned</code>, <code>identity.scim_deprovisioned</code> and <code>identity.scim_reactivated</code> are sent only after the change is saved. See <Link href="/docs/sso-setup">Set up SSO and SCIM</Link>.</p>
   </Item>
   <Item title="Status in the Statuspage v2 format, and clearer billing emails" where="visionxixlabs.com/status/api/v2 · public; billing emails go to owners, admins and finance viewers">
    <p>Status aggregators and vendor-monitoring tools can read V19&apos;s status from <code>/status/api/v2/summary.json</code> and <code>/status/api/v2/status.json</code>. A check that couldn&apos;t run is reported as degraded with &quot;Could not be checked&quot;, never as operational (<Link href="/docs/status-notifications#feeds">details</Link>). Failed-payment and cancellation emails now open the Invoices tab, where an owner or admin can update the card; the third reminder says it&apos;s the last, and a recovered payment gets a short confirmation (<Link href="/docs/usage-billing#invoices">details</Link>).</p>
   </Item>
  </DocSection>

  <DocSection id="2026-12-05" kicker="December 5, 2026" title="Daily work in the desktop app">
   <Item title="Review production changes in Tickets" where="Desktop → Tickets → Production changes · everyone can read; owners and admins record reviews">
    <p>Changes seen in your cloud audit logs that no V19 deploy explains now appear next to your tickets, with the 30-day counts: unexplained, seen in audit logs, refused at a gate and halted by a health check. Write what you found, for example the approved hotfix, and choose <strong>Mark reviewed</strong>. The review is recorded in the audit log; the change still counts as unexplained, because a review is not a deploy. <strong>Watched accounts</strong> warns when an account has sent nothing recently, since a silent watch looks just like a safe account.</p>
    <DocVideo src={`${M}/desktop-production-changes.mp4`} poster={`${M}/desktop-production-changes-poster.webp`} label="Recording a review of an unexplained production database change in the desktop app" caption="Recording a review for a database change made outside V19, then checking the watched accounts." />
    <p>Set-up and the rules for what counts as explained: <Link href="/docs/audit-logs#changes-outside-v19">Find production changes made outside V19</Link>.</p>
   </Item>
   <Item title="⌘K finds runs and remembers where you were" where="Desktop and cockpit · ⌘K on Mac, Ctrl+K on Windows and Linux">
    <p>Type any words in any order, such as &quot;payments failure&quot;. Places you opened from the menu before show first under <strong>Recent</strong> (kept on this device, at most five). <strong>Recent runs</strong> lists the newest deployment runs with their result and age; choosing one opens that exact run. If runs can&apos;t be read, the menu says so and every destination still works.</p>
    <DocVideo src={`${M}/desktop-cmdk.mp4`} poster={`${M}/desktop-cmdk-poster.webp`} label="Searching runs and settings with the command menu" caption="Searching for payments runs, then jumping to Settings, without leaving the keyboard." />
   </Item>
   <Item title="Your first governed deploy, with its receipt, on Home" where="Desktop → Home, and the cockpit · for two weeks after a workspace's first deploy">
    <p>Home shows the first deploy that had a commit, with <strong>Download evidence pack</strong>: the same release evidence pack as the cockpit, covering who asked and who approved, checks and artifact digests, the change ticket and audit events, the audit seal and an offline verifier.</p>
    <DocFigure src={`${M}/desktop-home.webp`} width={1600} height={1000} alt="Desktop Home with the setup checklist and the first governed deploy card" caption="Home with the four setup steps and the first governed deploy of payments-api to Staging." />
   </Item>
   <Item title="AI calls in Settings" where="Desktop → Settings → AI → AI calls, and cockpit → AI & Agents → AI call log">
    <p>Every AI provider call V19 made for the workspace: engine, model, result, time taken and tokens in and out, with success rate and p50/p95 latency per engine. Filter by engine to find the one that timed out. The cockpit shows the same log.</p>
    <DocFigure src={`${M}/desktop-ai-calls.webp`} width={1600} height={1000} alt="The AI call log in desktop Settings" caption="Six calls across four engines; one incident triage call timed out after 30 seconds." />
   </Item>
   <Item title="Check for updates from Settings" where="Desktop → Settings → General → About this app">
    <p><strong>Check for updates</strong> asks right away instead of waiting for the six-hourly check. When a newer version is ready, <strong>Update and restart</strong> installs it in under a minute and V19 reopens where you left off. Every update is signature-checked before it installs. Copies from the Microsoft Store or a package manager update there instead. More in <Link href="/docs/desktop-install">Install the desktop app</Link>.</p>
    <DocFigure src={`${M}/desktop-updates.webp`} width={1600} height={1000} alt="Desktop Settings offering version 0.1.37" caption="Installed 0.1.36; the check found 0.1.37 ready to install. Version numbers are an example." />
   </Item>
  </DocSection>

  <DocSection id="2026-12-05-access" kicker="December 5, 2026" title="Access, audit and evidence">
   <Item title="Just-in-time privileged access and break-glass" where="Cockpit → Privileged access and desktop → Settings → Team & security → Privileged access">
    <p>Ask for a higher role for 15 to 240 minutes with a reason and, if the policy says so, a ticket. Another owner or admin approves it (only an owner can approve admin access) and it ends on its own. Break-glass starts access at once for up to 60 minutes during an incident, without an approver, and is flagged for review afterwards. Full rules: <Link href="/docs/permissions-model#privileged-access">Just-in-time privileged access</Link>.</p>
    <DocVideo src={`${M}/cockpit-access.mp4`} poster={`${M}/cockpit-access-poster.webp`} label="Approving a time-limited admin request in the cockpit" caption="Alex approves Sam's 60-minute admin request with a note; it becomes active with its time left counting down, and last night's break-glass use waits for review." />
    <DocFigure src={`${M}/desktop-privileged-access.webp`} width={1600} height={1444} alt="Privileged access in desktop Settings" caption="The same requests, break-glass review and policy in the desktop app." />
   </Item>
   <Item title="Audit retention and legal holds" where="Cockpit → Audit & Security and desktop → Settings → Team & security → Audit · owners set retention">
    <p>Keep everything (the default) or 1 to 10 years. Shortening waits 7 days so one compromised owner can&apos;t remove history the same day. Removals go in whole sealed windows, are signed, and never touch anything under an active legal hold. Details: <Link href="/docs/audit-logs#retention">Retention and legal holds</Link>.</p>
    <DocFigure src={`${M}/desktop-retention.webp`} width={1600} height={578} alt="Retention set to 7 years with one active legal hold" caption="Seven-year retention with one active legal hold for a regulator inquiry." />
   </Item>
   <Item title="Evidence packs delivered on a schedule" where="Cockpit → Insights and desktop → Settings → Audit · owners and admins">
    <p>Pick DORA, SOX, SOC 2, PCI DSS, ISO 27001, HIPAA or HITRUST and monthly, quarterly or yearly. One hour into each new period V19 builds the pack for the one that ended, signs its digest, keeps a copy and can write it to your own S3, Azure Blob or Google Cloud Storage bucket. Details: <Link href="/docs/audit-logs#evidence-schedules">Deliver evidence packs on a schedule</Link>.</p>
    <DocFigure src={`${M}/desktop-evidence-schedules.webp`} width={1600} height={489} alt="Two evidence schedules, quarterly DORA and monthly SOX" caption="A quarterly DORA pack written to the compliance bucket and a monthly SOX pack kept in V19." />
   </Item>
   <Item title="SCIM works with Okta and Microsoft Entra ID as they really send it" where="Cockpit → Settings → Identity · for companies provisioning users">
    <p>V19&apos;s SCIM 2.0 service now accepts the request shapes Okta and Entra ID document sending, including Entra&apos;s URN paths, path-less replaces and lowercase operation keys, which were refused before. Set-up: <Link href="/docs/sso-setup">Set up company sign-in</Link>.</p>
   </Item>
  </DocSection>

  <DocSection id="2026-12-05-trust" kicker="December 5, 2026" title="Trust Center and status page">
   <Item title="What changed since your last review" where="visionxixlabs.com/trust/changes · public">
    <p>Enter the date of your last vendor review to see every security update, subprocessor change and document revision since, with a CSV for your file. See <Link href="/docs/trust-center#changes">the Trust Center guide</Link>.</p>
    <DocFigure src={`${M}/trust-changes.webp`} width={1600} height={1000} alt="Trust Center changes since December 3" caption="26 changes published since December 3, 2026." />
   </Item>
   <Item title="Questionnaire assistant, review pack and trust profile" where="visionxixlabs.com/trust · public">
    <p>Paste your questionnaire to match each question to a published answer, download every document in one ZIP with a SHA-256 manifest, or import the whole Trust Center as JSON at <code>/trust/profile.json</code>. Nothing new is claimed: no certifications, and self-assessments are marked as not audited. See <Link href="/docs/trust-center">the Trust Center guide</Link>.</p>
    <DocFigure src={`${M}/trust-questionnaire.webp`} width={1600} height={1075} alt="Questionnaire assistant results" caption="Five example questions, each matched to published text with a source link." />
   </Item>
   <Item title="Try to tamper with the audit trail" where="visionxixlabs.com/security · public, interactive">
    <p>Change who approved a deploy, delete an event, or rewrite a seal, and see which hourly seal stops verifying. <Link href="/security#tamper-test">Try it on the Security page</Link>.</p>
   </Item>
   <Item title="Status emails you control, maintenance that runs itself, and status webhooks" where="visionxixlabs.com/status · anyone; webhooks for workspaces">
    <p>Subscribe with double opt-in, choose which components you hear about, and get maintenance notices before, at the start and at the end of each window. Workspaces can route the same events to their own endpoints with <code>status.incident_updated</code> and <code>status.maintenance_updated</code>. See <Link href="/docs/status-notifications">Status page notifications</Link>.</p>
   </Item>
  </DocSection>

  <DocSection id="2026-12-05-delivery" kicker="December 5, 2026" title="Delivery, APIs and AI">
   <Item title="Pipeline speed and cancelling replaced runs" where="Cockpit → Runs and desktop → Deployments → Runs → Speed · owners and admins turn it on">
    <p>The Pipeline speed card shows how long your GitHub Actions runs wait for a runner compared with how long they run. Turn on <strong>Cancel replaced runs automatically</strong> per repository and V19 cancels older queued or running runs of the same workflow, branch and event when a newer one starts. Schedules and manual runs never count, and a default-branch run already in progress is never cancelled.</p>
   </Item>
   <Item title="Branch deploy rules and release signals in the cockpit" where="Cockpit → Governance → Branch deploy rules, Integrations → Release signals · owners and admins">
    <p>Setup that only the desktop app could do now also works in the browser, through the same server checks. Production rules still need a merged pull request, passing tests and promotion from an earlier environment. Release signals connect any of 26 read-only monitoring, incident, error, flag, GitOps and CI tools; secrets are never shown again after saving.</p>
   </Item>
   <Item title="Usage API for FinOps tools" where="GET /api/v1/usage · read-only key with the usage:read scope">
    <p>Pull AI usage per call (provider, model, tokens, settled cost) or the month&apos;s totals by day and model into your cost tools, as JSON or CSV. See <Link href="/docs/usage-billing">Usage and billing</Link>.</p>
   </Item>
   <Item title="Agent: web research with sources, and a mic that works everywhere" where="Desktop → Agent">
    <p>The Agent can research the web and shows its sources beside the answer. The mic falls back to recording a clip and transcribing it through the AI Gateway when the system speech service isn&apos;t available; the text lands in the message box for you to review and nothing is sent on its own. Each clip is one governed AI call under your workspace&apos;s AI policy and is never stored. See <Link href="/docs/surfaces">Product surfaces</Link>.</p>
   </Item>
   <Item title="V19 Hosting: deploy a folder, one-click databases, web analytics" where="vxl host deploy · Control → Hosting">
    <p>Deploy a folder from the command line with <code>vxl host deploy . --app web</code> (secrets files and build caches are left out), add Postgres 17 or Redis 7 on the server&apos;s private network with one click, and see page views without a third-party script. See <Link href="/docs/releaseops#hosting">V19 Hosting</Link>.</p>
   </Item>
  </DocSection>
  <DocFooterNav />
 </>;
}
