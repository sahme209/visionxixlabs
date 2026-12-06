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

  <DocSection id="2026-12-06-early" kicker="December 6, 2026 · early morning" title="Connectors for the Agent, security alerts and tests on your own server">
   <Item title="129 connectors the Agent can use, with a rule for each" where="Desktop → Apps &amp; Skills → Connectors · owners and admins connect; members can ask">
    <p>The Agent can now work in the services your team uses, such as Linear, Notion, Sentry or PagerDuty. Each connector carries an honest label: <strong>Tested</strong> (V19 tested it against a real account), <strong>Official · preview</strong> (run by the vendor, not yet tested by V19) or <strong>Community</strong> (open source, runs on your computer). An owner or admin connects it with the service&apos;s own sign-in or an API token, stored encrypted, and sets one rule: <strong>Reads only</strong> (the default: changes wait for a person&apos;s approval), <strong>Ask every time</strong>, <strong>Allowed</strong> or <strong>Blocked</strong>. Members who can&apos;t connect choose <strong>Ask an admin</strong>. Every Agent call to a connector is written to the audit trail before it is made. <Link href="/docs/mcp-tools#connectors" className="underline underline-offset-2">Connectors guide</Link>.</p>
    <DocFigure src={`${M}/desktop-connectors.webp`} width={1600} height={772} alt="Desktop Apps and Skills, Connectors list" caption="Connected, needs reconnecting, blocked and a member&apos;s request, with Northwind Bank&apos;s sample data." />
    <DocFigure src={`${M}/desktop-connector-detail.webp`} width={1600} height={411} alt="Linear connector details with the rule set to Allowed" caption="Each connector&apos;s details show its tools and what the Agent may do." />
   </Item>
   <Item title="Security alerts for sensitive changes" where="Cockpit → Settings → Security → Security alerts · owners and admins">
    <p>When someone makes a sensitive change, such as making someone an admin, removing company sign-in, changing audit retention, switching off an audit stream, using break-glass access, changing the network allow list or creating an API key, V19 raises an alert with who did it and when. Verified owners and admins get one email per five-minute check listing every new alert, and each alert also sends the <code>security.alert_raised</code> webhook. Changes that weaken sign-in or the audit trail are marked <strong>High</strong>. An owner can switch the emails off, but that switch is itself a high alert that is always emailed. The last 30 days are listed in Settings. <Link href="/docs/members#security-alerts" className="underline underline-offset-2">Members guide</Link>.</p>
    <DocFigure src={`${M}/cockpit-security-alerts.webp`} width={1600} height={789} alt="Security alerts with the email switch and five recent alerts" caption="Security alerts with sample data: two high alerts and three others from the last 30 days." />
   </Item>
   <Item title="Run a repository&apos;s tests on your own server" where="Cockpit → Runners · owners and admins switch a server on">
    <p>V19 Runner tests your commits on a server you rent instead of GitHub Actions, and posts the result on GitHub as <code>v19/tests</code>, which the V19 merge check reads. Add <code>.v19/ci.json</code> to the repository and switch a Hosting server on for test jobs. Pull requests from forks never run on your server, and jobs run in a locked-down container with no tokens or secrets. Runners shows every job, its log, a Cancel button and its time next to GitHub Actions for the same commit, including when V19 is slower. <Link href="/docs/runners" className="underline underline-offset-2">New guide: Run tests on your own server</Link>.</p>
    <DocFigure src={`${M}/cockpit-runners.webp`} width={1600} height={894} alt="Cockpit Runners page with a server, a speed comparison and test jobs" caption="Runners with sample data: one server, the speed against GitHub, and passed, failed and running jobs." />
   </Item>
   <Item title="Let the Agent set this up fills lists and nine more forms" where="Setup forms in the cockpit and the desktop app · when the workspace Agent is on">
    <p>The helper now fills list fields, such as jobs, redirects, firewall addresses, variables and runbook steps. It only adds rows and never removes one you already have. It now also works on hosting scaling, jobs, alerts, routing, app variables and log drains, on webhooks, on evidence schedules (cockpit and desktop) and on runbooks. Forms with longer answers show a price that covers them before you ask, and addresses with a key in them are refused.</p>
   </Item>
   <Item title="The Agent shows what it is doing" where="Desktop → Agent and the Agents dashboard">
    <p>A small capsule with one light sits beside the composer, on the live status line and on each agent in the Agents dashboard. Its light says whether the Agent is idle, thinking, working, waiting for your approval, done or blocked. It stays still when your system asks for reduced motion.</p>
   </Item>
   <Item title="V19 Support answers billing questions with your own plan" where="Support email, the contact form and signed-in chat · workspace owners and admins">
    <p>When an owner or admin asks about billing or cancelling, V19 Support now answers with that workspace&apos;s real state: the plan, whether payments are up to date, the next renewal, a trial&apos;s end, a scheduled cancellation or a failed payment. It never includes card or invoice details, and sends these facts only to the address on the account or a signed-in chat. Every billing reply links to <strong>Usage &amp; billing → Invoices</strong>, where Manage billing opens the billing portal. Anonymous chat and members get the general steps.</p>
   </Item>
   <Item title="Clearer website addresses" where="visionxixlabs.com">
    <p>Founding Supporters moved to <Link href="/supporters" className="underline underline-offset-2">/supporters</Link>, so <Link href="/support" className="underline underline-offset-2">/support</Link> is only customer support. &quot;Tell us&quot; correction links on /why and /compare open the contact form. Older off-topic articles under /insights were retired and now lead to <Link href="/why" className="underline underline-offset-2">Why V19</Link>. The product page has an &quot;On this page&quot; bar that stays at the top while you scroll, and its call to action comes last.</p>
   </Item>
   <Item title="Easier to read in light theme, and calmer failures" where="Desktop and cockpit">
    <p>Charts and their legends have more contrast in the light theme, and spacing follows one scale. The Terraform, local AI, clone and Azure panels show one calm notice with <strong>Try again</strong> when something fails, like the rest of the app.</p>
   </Item>
  </DocSection>

  <DocSection id="2026-12-06-late" kicker="December 5 to 6, 2026 · late night" title="Pull requests inside V19, Plan mode, routines and a network allow list">
   <Item title="Review, approve and merge pull requests inside V19" where="Desktop → Repositories → Pull requests · Cockpit → Pull requests · GitHub repositories">
    <p>The whole pull request loop for GitHub repositories now runs in V19, so nobody needs github.com to get a change into main. GitHub still stores the code. The list shows each open pull request with its author, checks and the V19 merge check. Open one to see files and diff, commits, checks, reviews and the approvals still needed. <strong>Ask for approval</strong> files a merge approval for the right people. <strong>Merge</strong> checks again first and refuses closed, draft, changed and not-passing pull requests; it merges exactly the commit that was reviewed.</p>
    <p>V19 also posts a <code>v19/merge-check</code> status on every open pull request into a branch a deploy rule covers. It uses the same rules as deploys: approvals, independent approver, AI coding agent changes, code owners and tests. If V19 can&apos;t read the whole change, the check fails rather than passes. Existing GitHub App installations must approve the new <strong>Commit statuses</strong> permission on GitHub first. Merges and approval requests are in the audit log.</p>
    <DocFigure src={`${M}/desktop-pull-requests.webp`} width={1600} height={678} alt="Repositories, Pull requests tab listing four open pull requests with check and merge-check states" caption="Open pull requests across payments-api and ledger-sync, with checks and the V19 merge check for each." />
    <DocFigure src={`${M}/desktop-pull-request-detail.webp`} width={1600} height={933} alt="Pull request detail showing what the merge still needs, checks, commits and changed files" caption="One pull request: what it still needs before merging, then checks, commits and the diff." />
   </Item>
   <Item title="Plan mode: the Agent plans first and you sign off" where="Desktop → Agent → mode menu · everyone who can use the Agent">
    <p>In <strong>Plan</strong> mode the Agent only reads. It looks into the request, then writes what it will change and where, how it will test it, how it ships (pull request, checks, merge and deploy approvals) and any risks or open questions. It never changes anything in this mode. When the plan is ready, the chat asks <strong>Ready to build this plan?</strong>: <strong>Build this plan</strong> switches to Build mode and goes ahead, <strong>Keep planning</strong> lets you reply with changes. Merges and staging or production deploys still wait for an approval.</p>
   </Item>
   <Item title="Routines: scheduled tasks and watches" where="Desktop → Agent → Details → Routines · ask the Agent in plain words">
    <p>Ask the Agent to do something on a schedule (&quot;every weekday at 9 AM New York time, summarise last night&apos;s failed deploys&quot;) or to watch something (&quot;tell me if production&apos;s error rate goes above 2%&quot;). A scheduled task runs hourly, daily, on weekdays or weekly at a local time and emails you the answer; if it needs a change, the change waits as a proposal for approval. A watch runs every 15 minutes, hourly or daily, only reads, and emails you only when something is wrong.</p>
    <p>Routines run as the person who made them and never write, merge or deploy on their own. A workspace can have up to 20 active routines; each run uses AI credits like any other Agent request. A routine pauses itself after three failed runs in a row, or when its creator leaves. Only the creator, an owner or an admin can pause, resume or delete one.</p>
    <DocFigure src={`${M}/desktop-agent-routines.webp`} width={1600} height={914} alt="Agent Details panel listing three routines: a weekday summary, an error-rate watch and a paused weekly check" caption="Routines in the Agent&apos;s Details panel: when each runs next, its last result, and pause or delete." />
   </Item>
   <Item title="Let the Agent set this up" where="Setup forms in the cockpit and the desktop app · when the workspace Agent is on">
    <p>Setup forms now have one quiet line at the top: <strong>Let the Agent set this up</strong>, with the price shown first (a free starter action, your own AI key, or about N¢ of AI credits). Say what you want and the Agent proposes values; review them, choose <strong>Fill the form</strong>, then press the form&apos;s own save. Nothing changes until you save, so the form&apos;s permissions and rules still decide. The Agent only picks from what the form already shows you, never fills in secrets (it tells you where to get the key) and lists anything it couldn&apos;t fill as &quot;Left for you&quot;. First forms: Hosting new app and add server, V19 Code connect server, branch deploy rules, deployment freezes and asking for elevated access.</p>
   </Item>
   <Item title="Changes written by AI coding agents need an outside approver" where="Cockpit → Governance → Branch deploy rules and AI coding agents · Desktop → Settings → Environments">
    <p>A new deploy rule requires an approver who didn&apos;t direct or write the change whenever an AI coding agent worked on it, whichever vendor. V19 recognises GitHub Copilot, Codex, Cursor, Devin, Jules, Codegen and Claude Code, and admins can add their own in-house agents. It looks for the agent&apos;s mark in the pull request author, branch name, commit authors and commit or pull request trailers, and records where it found it. The desktop deploy panel names the agents found. If V19 can&apos;t read the whole change, it blocks rather than guesses. See <Link href="/docs/governance-approvals#rules">Approval rules</Link>.</p>
   </Item>
   <Item title="Network allow list for the whole workspace" where="Cockpit → Settings → Security → Network allow list · owners change it">
    <p>Owners can now limit which networks can open the workspace, for example the office and VPN. It applies to the cockpit and the desktop app, and to API keys if you tick <strong>Include API keys</strong>; each key&apos;s own IP list still applies on top. Start with <strong>Monitor</strong>: nobody is blocked, and V19 lists who connected from outside the list in the last 7 days. <strong>Enforce</strong> blocks the rest, and V19 won&apos;t let you save it if your own address isn&apos;t on the list. A blocked person sees which address they came from and keeps access to their other workspaces. Each change and each first refusal is in the audit log. More in <Link href="/docs/members#sso">Members and roles</Link>.</p>
    <DocFigure src={`${M}/cockpit-network-allow-list.webp`} width={1600} height={672} alt="Network allow list with Off, Monitor and Enforce modes, allowed networks and Include API keys" caption="Monitor mode: nobody is blocked while you check who would be." />
   </Item>
   <Item title="Changes gets its own tab in the desktop app" where="Desktop → Changes (⌘3)">
    <p>Production changes nobody approved now have their own <strong>Changes</strong> tab right after Tickets, in the same order as the cockpit. Unreviewed changes count on the tab, in the bell, in ⌘K and as an alert. If V19 can&apos;t read them, the count shows as unknown, never as 0. ⌘1 to ⌘9 follow the tab row, with Documentation on ⌘9. Tickets keeps Tickets and Change requests.</p>
   </Item>
   <Item title="⌘K finds exact sections, and every count opens its section" where="Cockpit → ⌘K and Overview · Desktop → ⌘K">
    <p>Cockpit ⌘K now opens the exact section inside a page: typing &quot;legal hold&quot;, &quot;SIEM&quot;, &quot;freeze&quot; or &quot;canary&quot; lists the match and opens the page at that heading, switching tab if needed. Desktop ⌘K also finds cockpit-only pages such as the Auditor Room and V19-run servers. On the cockpit Overview, each waiting count opens the section where it is decided, for example agent actions waiting for approval.</p>
   </Item>
   <Item title="Plain language on the status page" where="visionxixlabs.com/status and status emails">
    <p>Components have plain names (&quot;Slack and Teams notifications&quot;, &quot;AI models&quot;, &quot;Background jobs&quot;) and incidents read &quot;Investigating&quot;, &quot;Cause identified&quot;, &quot;Monitoring a fix&quot; and &quot;Resolved&quot;, with minor or major impact. The pages behind the links in status emails match the rest of the site.</p>
   </Item>
   <Item title="Calmer screens across the apps and website" where="Desktop, cockpit and website">
    <p>Failed reads now show one quiet notice with <strong>Try again</strong> instead of coloured banners, and loading and empty states look the same everywhere. Each page header has one main action. On the website, the floating Privacy choices button goes away once you choose; the footer link reopens it. The Trust Center reads better on phones.</p>
   </Item>
  </DocSection>

  <DocSection id="2026-12-06-overnight" kicker="December 5 to 6, 2026 · overnight" title="Several agents at once, deploy gating in other CI/CD tools and an honest way out">
   <Item title="Run several agents at once" where="Desktop → Agent · everyone who can use the Agent">
    <p>Up to eight agents can be open at once. The <strong>Agents</strong> bar above the chat shows each one with a state dot and counts (&quot;1 needs you · 2 working&quot;). Choose <strong>Agents</strong> for the dashboard: agents that need you come first, then working ones with what each is doing, then idle ones with the first line of their last answer. Its task box starts a new agent in Build mode in its own chat. Leaving the Agent tab or switching to another agent no longer stops a running request; the result is there when you come back. A working agent can&apos;t be closed until it is stopped, and closing keeps the conversation in history. While App control is operating the app, switching agents is turned off.</p>
    <DocFigure src={`${M}/desktop-agents-dashboard.webp`} width={1600} height={931} alt="The Agents dashboard with one agent waiting for approval and two working" caption="Three agents: the rate-limiting change waits for an approval, two others are reading the repository." />
   </Item>
   <Item title="The Agent can ship what it builds" where="Desktop → Agent in Build mode · turned on by an owner or admin">
    <p>In Build mode the Agent can now take a change from a <code>v19/</code> branch to a live app: pull request, checks, a governed merge and a deploy with V19 Hosting. An owner or admin turns on <strong>List hosted apps</strong>, <strong>Merge a pull request</strong> and <strong>Deploy a hosted app</strong> in Cockpit → AI &amp; Agents (workspaces already set up see <strong>Let the Agent ship</strong>). A merge needs green checks on the exact commit and a person&apos;s approval of that commit; a new push needs a new approval. Dev and test deploys start straight away; UAT, staging and production always wait for a person, and every freeze, policy and check of a normal deploy applies. The Agent files the request and says who decides; it never approves. In a workspace whose only member is its owner, the owner can approve their own request from the desktop app after a sign-in in the last 12 hours, if nobody joined or left in the last 24 hours. It is recorded as self-approved and stops counting once a second person joins.</p>
   </Item>
   <Item title="Pipeline speed finds flaky jobs and the test behind them" where="Desktop → Deployments → Runs → Speed and Cockpit → Control → Runs">
    <p><strong>What to fix</strong> now lists a job that failed and then passed when the same run was re-run, with no code change, in two or more runs. It shows the step that failed, the runner minutes the failed attempts used and how much later results came. V19 also reads the failed attempts&apos; logs and lists the test names the test runner printed (Vitest, Jest, pytest, Go, RSpec and Maven). A summary job that only failed because another job did isn&apos;t counted. The fix never says to skip the test. On V19&apos;s own repository it found one Vitest test that was failing about once a day, and we fixed it.</p>
   </Item>
   <Item title="A run is now a flight path" where="Desktop → Deployments → Runs → Live pipeline and Cockpit → Control → Runs">
    <p>A pipeline run opens as one track drawn at true time scale instead of a row of boxes. Stages that ran side by side fan out into lanes, and a longer stage is a longer stretch. A dotted lead-in is the time a stage waited for a runner. A small tick marks where the stage usually ends, so a running stage shows how far it still has to go. Each approval gate stands on the track with one slot per approval: a green check for each approval given and a dashed ring for the one still owed. The commit sits where the run is right now: at the head of the running stage, at the gate waiting for a person, or at the stage that failed. Under the track, <strong>Where the time went</strong> splits the run into running, waiting for a runner and waiting for people.</p>
    <p>Choose a lane to open that stage&apos;s jobs, steps and logs. <strong>Layers</strong> shows the same run as one floor per environment, with the approvals on the lift between two floors. <strong>Stage map</strong> and <strong>Timeline</strong> are still there. Every length and number comes from the run itself; a stage that hasn&apos;t started is dotted and shows its usual duration only when one is known. The view follows your light or dark theme and stops moving when your system asks for reduced motion.</p>
   </Item>
   <Item title="Azure DevOps, GitLab, Harness and Octopus Deploy can wait on V19" where="Cockpit → Control → Agent gateway · owners and admins set it up">
    <p>Deployments in these four tools can now wait for a V19 decision before the deployment job starts. Each one becomes an ordinary request decided by the environment&apos;s approver group, approval level, two-person rule, separation of duties and freezes, and V19 then lets it go ahead or stops it in the tool itself. Setup steps for each tool are on the page. The Harness and Octopus Deploy connections follow the vendors&apos; published APIs and are tested, but haven&apos;t yet run against a live account. Full guide: <Link href="/docs/agent-gateway#other-ci-cd">Deployments in other CI/CD tools</Link>.</p>
    <DocFigure src={`${M}/cockpit-gateway-other-tools.webp`} width={1600} height={532} alt="Deployments in other CI/CD tools with GitLab setup steps" caption="GitLab setup: a V19 approver user in GitLab, a protected environment and a Deployment webhook to V19." />
   </Item>
   <Item title="People who wrote the change can&apos;t approve its deploy" where="Desktop → Settings → Environments → Configure and Cockpit → Governance → Branch deploy rules">
    <p>For GitHub repositories, a branch deploy rule can now require an approver who didn&apos;t write, commit or open the change. V19 checks every commit since the environment&apos;s last successful deploy and the pull request&apos;s author, refuses a contributor&apos;s approval, shows it in the readiness check and checks again at deploy. If it can&apos;t read the full list it blocks rather than guesses. See <Link href="/docs/governance-approvals#rules">Approval rules</Link>.</p>
   </Item>
   <Item title="If V19 can&apos;t be reached" where="Cockpit → Control → Agent gateway · owners">
    <p>By default, a release that needs V19 stops or waits while V19 is down, and changes nothing. An owner can instead set a signed fallback rule for chosen repositories and environments: after V19 has given no answer for the whole wait (5 to 240 minutes), the release goes ahead and is recorded as an emergency change for owners and admins to review afterwards. Any answer from V19, even &quot;pending&quot;, restarts the wait. Removing V19&apos;s protection rule in GitHub is now flagged too. Step by step: <Link href="/docs/break-glass">Break-glass runbook</Link>.</p>
   </Item>
   <Item title="If you leave V19, and a complete export" where="Trust Center → If you leave V19 · Cockpit → Audit &amp; Security · owners">
    <p>A new public page, <a href="/trust/leaving">If you leave V19</a>, says what you can take, how long we keep it and how to cut every connection, quoting the Terms. The cockpit&apos;s main export is now <strong>Download everything (ZIP)</strong>: every record for the workspace, one file per table, with no row limit, row counts and a SHA-256 checksum for each file. Secrets are never exported. The earlier 5,000-row file stays as <strong>Quick JSON summary</strong>. Source-code escrow is offered on request for annual commitments; the page says plainly that no escrow agent is signed yet.</p>
    <DocFigure src={`${M}/web-trust-leaving.webp`} width={1600} height={911} alt="If you leave V19 page with the first steps: download everything and cut every connection" caption="The first two steps on /trust/leaving." />
   </Item>
   <Item title="⌘K can start work and find any Settings section" where="Desktop → ⌘K (Ctrl+K on Windows)">
    <p>A new <strong>Do</strong> group starts work on the exact screen: <strong>Start a deploy</strong>, <strong>Plan a change request</strong>, <strong>Review approvals waiting on me</strong> and <strong>Open the latest failed run</strong>. Typing also finds Settings sections by their words: &quot;legal hold&quot; finds Audit and &quot;SSO&quot; finds Identity.</p>
    <DocFigure src={`${M}/desktop-command-menu-do.webp`} width={1600} height={611} alt="Command menu showing Start a deploy under Do and Settings General under Settings" caption="Typing &quot;start&quot; shows the Do action and a matching Settings section." />
   </Item>
   <Item title="Settings: Models, Audit, Git and PRs, Agents" where="Desktop → Settings">
    <p><strong>Audit</strong> is split into four pages (Log and export, Evidence packs, Retention and holds, SIEM streams) and <strong>Agents</strong> into two (How the Agent works, Connect a coding agent). Models, Git &amp; PRs and Environments now show a failed read or save inside the list with <strong>Try again</strong>. Members who aren&apos;t owners or admins see which models are approved, with a note on who can change them. Fixed: the deploy target in Environments → Configure no longer stays on &quot;Loading&quot; when a read fails.</p>
   </Item>
   <Item title="Why V19, and one main action per page" where="Website, desktop and cockpit">
    <p>A new <a href="/why">Why V19</a> page answers the questions a buyer asks, each marked &quot;V19 does this today&quot;, &quot;Partly, today&quot; or &quot;Not yet&quot;. Across the desktop app and the cockpit every button now uses one set of styles: one white main action per page header, placed last, with quiet utility buttons beside it. The website uses one set of radii, button heights and motion speeds, and no text smaller than 12px.</p>
   </Item>
  </DocSection>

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
   <Item title="Review production changes in Tickets" where="Desktop → Changes · everyone can read; owners and admins record reviews">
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
   <Item title="Evidence packs delivered on a schedule" where="Cockpit → Audit & security → Evidence for auditors and desktop → Settings → Audit · owners and admins">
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
