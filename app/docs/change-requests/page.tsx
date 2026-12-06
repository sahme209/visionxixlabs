import type { Metadata } from "next";
import Link from "next/link";
import { DocFigure, DocFooterNav, DocHeader, DocSection, DocVideo } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Change tickets, change requests and the change calendar — V19 Documentation",
 description: "Raise a V19 change ticket or a full change request, book it on the change calendar against windows and freezes, and deploy it while its window is open. Tickets close themselves from what the deploy did.",
 alternates: { canonical: "/docs/change-requests" },
};

const M = "/docs/whats-new/2026-12-05";

export default function ChangeRequestsDocsPage() {
 return <>
  <DocHeader kicker="Ship changes" title="Change tickets, change requests and the calendar."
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
   <p><strong>Deployments</strong> has three tabs: <strong>Deploy</strong> to start a change, <strong>Runs</strong> to follow it, and <strong>Calendar</strong>. Calendar shows the change calendar (below) and, under it, <strong>Scheduled changes</strong>: submitted change requests whose window hasn&apos;t ended, soonest first. Each row shows the environment, the window and its readiness: <strong>Ready for approval</strong>, or what still needs attention, such as a second approver.</p>
   <DocFigure src={`${M}/desktop-scheduled.webp`} width={1600} height={1000} alt="Scheduled changes with one release in its window and one waiting" caption="The checkout fix&apos;s window is open, so Deploy in window is available. The ledger batch opens in 20 hours and still needs a second approver." />
  </DocSection>

  <DocSection id="deploy-in-window" kicker="04" title="Deploy in window">
   <p><strong>Deploy in window</strong> is on only while the window is open. It opens Deploy with the change request&apos;s environment selected and the request linked, with a short note naming both. If the environment isn&apos;t one of yours, the note says so and you pick one. Nothing is dispatched for you: checking readiness and dispatching stay with you, and every gate (approvals, freezes, branch rules and checks) still applies. <strong>Clear</strong> removes the link.</p>
   <DocFigure src={`${M}/desktop-deploy-in-window.webp`} width={1600} height={1000} alt="Deploy with Production selected and a note linking the checkout fix change request" caption="Deploy opened from the checkout fix&apos;s window: Production is selected and the change request is linked." />
   <p>The <strong>Submitted</strong> card in the delivery summary opens Change requests filtered to Submitted, and the summary names the next booked window.</p>
  </DocSection>

  <DocSection id="v19-change-tickets" kicker="05" title="V19 change tickets">
   <p>Not every change needs a five-step release plan. A <strong>V19 change ticket</strong> is the light version: a title, a summary, the environment, a window, a rollback plan and, if you know it, the commit. Raise one from <strong>Tickets → Change requests</strong> (New change ticket), from the cockpit <strong>Tickets</strong> page, or by clicking a free stretch on the change calendar. Each ticket gets a key such as <strong>V19-12</strong>.</p>
   <ul className="list-disc space-y-2 pl-5 text-zinc-300">
    <li><strong>Risk you can read.</strong> V19 scores each ticket from facts it already has and lists the reasons: production, a freeze, outside the change windows, overlapping another change, a recent failure rate of 20% or more on that environment, or no rollback plan. Low and medium risk need one approver; high risk needs two.</li>
    <li><strong>Separation of duties.</strong> The person who raised a ticket can&apos;t approve it, each approver counts once, and someone who approved it can&apos;t be the one who deploys with it.</li>
    <li><strong>One ticket, one deploy.</strong> Set an environment&apos;s change-ticket rule to <strong>Approved V19 change ticket</strong> in cockpit Governance. Deploys to it then need an approved V19 ticket for that environment whose window is open, and each ticket is used once.</li>
    <li><strong>It closes itself.</strong> A failed deploy closes the ticket as failed straight away. A good deploy is watched for 24 hours, then closes as successful, or successful with issues if incidents were raised in that time. A window that ends with nothing shipped closes as not implemented.</li>
   </ul>
   <p>Jira and ServiceNow stay fully supported: keep them as the rule for environments where your change process already lives there, and their tickets still show on the calendar.</p>
  </DocSection>

  <DocSection id="change-calendar" kicker="06" title="The change calendar">
   <p>Open <strong>Deployments → Calendar</strong> in the desktop app, or <strong>Change calendar</strong> in the cockpit. Each environment is one lane: its change windows, freezes (striped), booked V19 tickets, Jira and ServiceNow tickets and the deploys that actually happened, with a line for now. The windows and freezes come from the same rules the deploy gates check, so the calendar can&apos;t disagree with the gate.</p>
   <p>Under the lanes, V19 lists conflicts for open tickets: booked into a freeze, outside the change windows, or overlapping another change on the same environment. <strong>Find a free slot</strong> suggests the next open stretches of the length you need and marks the hour of day when this environment has failed least (from at least five past deploys; hours are in UTC).</p>
   <p>An owner or admin can create a private feed link under <strong>Add to your calendar app</strong> so Google Calendar, Outlook or Apple Calendar show the tickets and freezes. Your calendar app decides how often it refreshes. Creating a new link turns the old one off, and the link can be turned off at any time.</p>
  </DocSection>

  <DocSection id="related" kicker="07" title="Related">
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>Who approves and how: <Link href="/docs/approval-workflow">Approval workflow</Link>.</li>
    <li>Environment rules and deployment checks in desktop Settings: <Link href="/docs/settings#desktop-workspace-admin">Settings guide</Link>.</li>
    <li>The evidence a release leaves behind: <Link href="/docs/releaseops#evidence-pack">Release evidence</Link>.</li>
   </ul>
  </DocSection>

  <DocFooterNav />
 </>;
}
