import type { Metadata } from "next";
import Link from "next/link";
import { DocFigure, DocFooterNav, DocHeader, DocSection, DocVideo } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Change tickets, change requests and scheduled deploys — V19 Documentation",
 description: "Raise a V19 change ticket or a full change request in Tickets → Change requests, see it on the deploy calendar, and deploy it while its window is open. V19 change tickets close themselves from what the deploy did.",
 alternates: { canonical: "/docs/change-requests" },
};

const M = "/docs/whats-new/2026-12-05";

export default function ChangeRequestsDocsPage() {
 return <>
  <DocHeader kicker="Ship changes" title="Change requests and scheduled deploys."
   summary="When a change needs a change window, named owners and a way back, raise a change request in the desktop app under Tickets → Change requests. Once it is submitted, it waits in Deployments → Calendar and can be deployed while its window is open." />

  <DocSection id="raise" kicker="01" title="Raise a change request">
   <p>Open <strong>Tickets → Change requests</strong> and choose <strong>Plan a release</strong>. The form has five steps, and each must be complete before you can submit:</p>
   <ol className="list-decimal space-y-2 pl-5 text-zinc-300">
    <li><strong>Window</strong>: the title, when the change window starts and ends, and the time zone to show it in.</li>
    <li><strong>Scope</strong>: the applications, clients, repositories and production pull requests the change covers, its type, priority and business impact.</li>
    <li><strong>Execution</strong>: the deployment method and owner, and any manual step with its owner and how to check it.</li>
    <li><strong>Validation</strong>: the exact technical check in production, the functional check and who does it, and the monitoring plan.</li>
    <li><strong>Recovery</strong>: the exact rollback instruction, whether a backup is required (with its evidence) and the escalation owner.</li>
   </ol>
   <p><strong>Submit release request</strong> saves it. Saved requests are listed with their window on a timeline, and selecting one shows its overview, evidence and logs. Links to saved releases, ⌘K and Needs you all open them here.</p>
   <DocFigure src={`${M}/desktop-change-requests.webp`} width={1600} height={1000} alt="Tickets Change requests with three releases and the selected release's details" caption="Three Northwind Bank releases: two submitted for production and one draft for staging. Sample data." />
  </DocSection>

  <DocSection id="from-home" kicker="02" title="Or let a plan raise it">
   <p>On the desktop Home screen, type a goal such as &quot;Ship the checkout fix to production from main&quot; and choose <strong>Create plan</strong>. For staging and production, the first step records the change request; the following steps run the checks, ask for approval and deploy. <strong>Run the plan</strong> goes through them in order and stops wherever a person is needed.</p>
   <DocVideo src={`${M}/desktop-home-run-plan.mp4`} poster={`${M}/desktop-home-run-plan-poster.webp`} label="Run the plan: the change request and checks finish, then the plan waits for approvers" caption="Alex Rivera presses Run the plan. The change request is saved, the checks pass, and the plan waits for an approver. Sample data." />
  </DocSection>

  <DocSection id="scheduled" kicker="03" title="Calendar: changes waiting for their window">
   <p><strong>Deployments</strong> has three tabs: <strong>Deploy</strong> to start a change, <strong>Runs</strong> to follow it, and <strong>Calendar</strong>. Calendar holds the team&apos;s deploy calendar (booked deploy slots, change windows and freezes) and, below it, the submitted change requests whose window hasn&apos;t ended, soonest first. Each row shows the environment, the window and its readiness: <strong>Ready for approval</strong>, or what still needs attention, such as a second approver.</p>
   <p>A regular release doesn&apos;t need booking every week: in the booking form choose <strong>Repeats</strong> (every day, every weekday, every week or every two weeks) and how many slots, up to 26. Each one is checked on its own, so a slot that would land in a freeze is left out and named while the others are booked. On a slot you have, <strong>Change</strong> edits what it&apos;s for or moves its time (the new time is checked like a booking), <strong>Hand over</strong> gives it to a teammate who will do the deploy, <strong>Done, end it now</strong> gives the rest of an open slot back, and <strong>Cancel this and the later ones</strong> cancels the rest of a repeating booking. Every one of these is in the audit log.</p>
   <p>An owner or admin can make an environment <strong>need a booked slot</strong> in the cockpit under <strong>Governance → Deploy calendar</strong>. A deploy there then goes ahead only while your own slot is open, from 15 minutes before it starts until it ends; otherwise Deploy says why and offers <strong>Book a slot</strong>. Rollbacks and the emergency bypass are never held. When the environment deploys one at a time, people in their booked slot go ahead of deploys without one, after rollbacks.</p>
   <p>A pipeline that deploys with an API key books its own slot as the key&apos;s owner: give the key the <code>deploy:slots</code> scope and call <code>POST /api/v1/deploy-slots</code> with the environment, a title and <code>startsAt</code> of <code>now</code>, <code>next</code> (the first clear time) or an exact time, or run <code>vxl slot book</code> then <code>vxl slot wait</code>. The slot goes through the same checks as yours and shows on the calendar under the owner&apos;s name with the key&apos;s name. Booking again with the same title returns the same slot. The SDK guide has the details.</p>
   <p>The rule also holds runs V19 doesn&apos;t start itself. A GitHub Actions run held by the V19 App, and an agent&apos;s or outside tool&apos;s deploy on the Agent gateway (Azure DevOps, GitLab, Harness, Octopus Deploy), go on only while an open slot covers them: one that names their repository, or the open slot of the person who approved them or owns the API key. Such a run waits and goes on by itself when a slot opens; it is never failed for waiting. Planned and what happened lists these deploys too, and says how each went out. V19 can only list a run it heard of: one that passed its protection rule with one deploy at a time on, or asked the Agent gateway.</p>
   <DocFigure src={`${M}/desktop-scheduled.webp`} width={1600} height={1000} alt="Deployments Calendar tab list of change requests, with one release in its window and one waiting" caption="The checkout fix&apos;s window is open, so Deploy in window is available. The ledger batch opens in 20 hours and still needs a second approver." />
  </DocSection>

  <DocSection id="deploy-in-window" kicker="04" title="Deploy in window">
   <p><strong>Deploy in window</strong> is on only while the window is open. It opens Deploy with the change request&apos;s environment selected and the request linked, with a short note naming both. If the environment isn&apos;t one of yours, the note says so and you pick one. Nothing is dispatched for you: checking readiness and dispatching stay with you, and every gate (approvals, freezes, branch rules and checks) still applies. <strong>Clear</strong> removes the link.</p>
   <DocFigure src={`${M}/desktop-deploy-in-window.webp`} width={1600} height={1000} alt="Deploy with Production selected and a note linking the checkout fix change request" caption="Deploy opened from the checkout fix&apos;s window: Production is selected and the change request is linked." />
   <p>The <strong>Submitted</strong> card in the delivery summary opens Change requests filtered to Submitted, and the summary names the next booked window.</p>
  </DocSection>

  <DocSection id="v19-change-tickets" kicker="05" title="V19 change tickets">
   <p>Not every change needs a five-step release plan. A <strong>V19 change ticket</strong> is the light version: a title, a summary, the environment, a window, a rollback plan and, if you know it, the commit. Raise one with <strong>New change ticket</strong> at the top of <strong>Tickets → Change requests</strong>, or from the cockpit <strong>Tickets</strong> page. Each ticket gets a key such as <strong>V19-12</strong> and is booked on the deploy calendar, so the team sees it beside everyone else&apos;s slots. The form shows free slots straight away: the next open stretches of the length you need, inside the change windows and clear of freezes and other bookings, and marks the hour of day this environment has failed least (from at least five past deploys; hours in UTC).</p>
   <ul className="list-disc space-y-2 pl-5 text-zinc-300">
    <li><strong>Read at a glance.</strong> Tickets sit in lanes in the order you act on them: <strong>Needs your decision</strong>, <strong>Happening now</strong>, <strong>Coming up</strong> and a folded <strong>Finished</strong>. Each shows a five-step track (raised, approved, window open, deployed, closed), the one time that matters (&ldquo;25 min left to deploy&rdquo;) and your next step in a sentence. The list refreshes itself every 30 seconds.</li>
    <li><strong>Deploy under it.</strong> In the desktop app, once the window is open and you didn&apos;t approve the ticket, <strong>Deploy under it</strong> opens Deployments → Deploy on its environment with the ticket filled in. You still check readiness and deploy.</li>
    <li><strong>Risk you can read, before you raise it.</strong> The form shows the rating, its reasons and the approvers needed as you type; nothing is saved until you raise it. V19 scores each ticket from facts it already has and lists the reasons: production, a freeze, outside the change windows, overlapping another booking, a recent failure rate of 20% or more on that environment, or no rollback plan. Low and medium risk need one approver; high risk needs two.</li>
    <li><strong>Three kinds of change.</strong> <strong>Normal</strong> is the default. <strong>Standard</strong> is a routine change agreed once: an owner or admin proposes it in cockpit <strong>Tickets → Standard changes</strong> (environment, optional repository, longest window, rollback plan) and a second owner or admin approves it. A ticket raised from it is approved straight away when it fits: same environment and repository, no longer than allowed, and no freeze, closed window or overlapping booking. If it doesn&apos;t fit, it goes for normal approval and the form says why before you raise it. <strong>Emergency</strong> is for something broken now: say what is broken, the window can start at once and lasts at most 6 hours, and one approver decides whatever the risk. It still can&apos;t pass a freeze; <a href="/docs/break-glass" className="underline underline-offset-2">break-glass</a> stays the way past one. Once deployed, someone other than the requester writes a short review within 3 days; until then it shows <strong>Review due</strong> in their Needs your decision lane, and once it is overdue V19 emails the requester and the people who can write it, once. The list also says how many emergency changes there were in the last 30 days and how many reviews are overdue.</li>
    <li><strong>Move the window.</strong> The person who raised a ticket, or an owner or admin, can move its window until a deploy is made under it. Before you press Move, V19 says what it does to the approval: a window inside the approved one stays approved; any other move needs approval again, and the approvers are told. The slot on the deploy calendar moves with it.</li>
    <li><strong>From a pipeline.</strong> A CI job can raise its own V19 change ticket with an API key that has the <code>change:tickets</code> scope (<code>POST /api/v1/v19-change-tickets</code>), wait until <code>standing.mayDeployNow</code> is true, then deploy with <code>changeTicket</code> set to its key. The ticket belongs to the key&apos;s owner, so they can&apos;t approve it themselves. The SDKs in TypeScript, Python, Go and Swift wrap it.</li>
    <li><strong>Emails.</strong> People who can approve and have switched on approval emails (cockpit <strong>Services → Email notifications</strong>) get one email when a ticket needs them, and one more if it still waits when its window is 2 hours away. The requester gets one email when it is approved or rejected, with who decided and their note.</li>
    <li><strong>How changes went.</strong> Above the list one line counts the last 30 days: changes raised, how many of those deployed went well (shown once three have), failures, the median time to approval and emergencies. Owners and admins download every ticket in a period as CSV from cockpit <strong>Audit &amp; Security → Evidence for auditors</strong>: risk and reasons, who asked and approved, the window, how it closed and emergency reviews.</li>
    <li><strong>Separation of duties.</strong> The person who raised a ticket can&apos;t approve it, each approver counts once, and someone who approved it can&apos;t be the one who deploys with it.</li>
    <li><strong>One ticket, one deploy.</strong> Set an environment&apos;s change-ticket rule to <strong>Approved V19 change ticket</strong> in cockpit Governance. Deploys to it then need an approved V19 ticket for that environment whose window is open, and each ticket is used once.</li>
    <li><strong>It closes itself.</strong> A failed deploy closes the ticket as failed straight away. A good deploy is watched for 24 hours, then closes as successful, or successful with issues if incidents were raised in that time. A window that ends with nothing shipped closes as not implemented. Withdrawing or rejecting a ticket cancels its calendar slot.</li>
   </ul>
   <p>Jira and ServiceNow stay fully supported: keep them as the rule for environments where your change process already lives there.</p>
  </DocSection>

  <DocSection id="related" kicker="06" title="Related">
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>Who approves and how: <Link href="/docs/approval-workflow">Approval workflow</Link>.</li>
    <li>Environment rules and deployment checks in desktop Settings: <Link href="/docs/settings#desktop-workspace-admin">Settings guide</Link>.</li>
    <li>The evidence a release leaves behind: <Link href="/docs/releaseops#evidence-pack">Release evidence</Link>.</li>
   </ul>
  </DocSection>

  <DocFooterNav />
 </>;
}
