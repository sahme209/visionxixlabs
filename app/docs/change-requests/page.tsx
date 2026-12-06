import type { Metadata } from "next";
import Link from "next/link";
import { DocFigure, DocFooterNav, DocHeader, DocSection, DocVideo } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Change requests and scheduled deploys — V19 Documentation",
 description: "Raise a change request with a window, scope, validation and rollback in Tickets → Change requests, then deploy it from Deployments → Calendar while its window is open.",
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
   <DocFigure src={`${M}/desktop-scheduled.webp`} width={1600} height={1000} alt="Deployments Calendar tab list of change requests, with one release in its window and one waiting" caption="The checkout fix&apos;s window is open, so Deploy in window is available. The ledger batch opens in 20 hours and still needs a second approver." />
  </DocSection>

  <DocSection id="deploy-in-window" kicker="04" title="Deploy in window">
   <p><strong>Deploy in window</strong> is on only while the window is open. It opens Deploy with the change request&apos;s environment selected and the request linked, with a short note naming both. If the environment isn&apos;t one of yours, the note says so and you pick one. Nothing is dispatched for you: checking readiness and dispatching stay with you, and every gate (approvals, freezes, branch rules and checks) still applies. <strong>Clear</strong> removes the link.</p>
   <DocFigure src={`${M}/desktop-deploy-in-window.webp`} width={1600} height={1000} alt="Deploy with Production selected and a note linking the checkout fix change request" caption="Deploy opened from the checkout fix&apos;s window: Production is selected and the change request is linked." />
   <p>The <strong>Submitted</strong> card in the delivery summary opens Change requests filtered to Submitted, and the summary names the next booked window.</p>
  </DocSection>

  <DocSection id="related" kicker="05" title="Related">
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>Who approves and how: <Link href="/docs/approval-workflow">Approval workflow</Link>.</li>
    <li>Environment rules and deployment checks in desktop Settings: <Link href="/docs/settings#desktop-workspace-admin">Settings guide</Link>.</li>
    <li>The evidence a release leaves behind: <Link href="/docs/releaseops#evidence-pack">Release evidence</Link>.</li>
   </ul>
  </DocSection>

  <DocFooterNav />
 </>;
}
