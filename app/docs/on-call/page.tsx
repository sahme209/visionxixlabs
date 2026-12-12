import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocGlance, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "V19 On-call — V19 Documentation",
 description: "Page the right person when a deployment incident opens, escalate when nobody answers, and name the change that caused it on every page.",
 alternates: { canonical: "/docs/on-call" },
};

const M = "/docs/whats-new/2026-12-07";
const a = "underline underline-offset-2";

export default function OnCallDocsPage() {
 return <>
  <DocHeader kicker="Configure delivery" title="V19 On-call: page the right person, with the change that caused it"
   summary="When a deployment incident opens, V19 pages whoever is on call, escalates if nobody acknowledges, and puts the release that caused it on the page. The person paged starts from the cause, not from a search." />
  <DocGlance items={[
   { label: "Where", text: <>Set up in the cockpit under On-call. Answer pages in the desktop app, Tickets → On-call, or from the email.</> },
   { label: "Who", text: "Owners and admins set up schedules and escalation. Everyone can see who is on call and acknowledge their own pages." },
   { label: "Never", text: "A page is never left unseen: if nobody is on call, V19 pages the workspace owners and admins instead." },
   { label: "Cost", text: "Included. No per-seat or per-page charge." },
  ]} />
  <Callout variant="info" title="Beside PagerDuty, Opsgenie and Grafana IRM">Those integrations stay the default and keep working. Use V19 On-call on its own, or alongside them, for example for a team that has no paging tool yet.</Callout>
  <DocFigure src={`${M}/oncall.webp`} width={1600} height={1068} alt="Desktop Tickets, On-call tab: a critical page waiting to be acknowledged with its linked change, who is on call for two schedules, one open and one recently closed page" caption="Tickets → On-call in the desktop app. The page at the top is paging you, names the release that caused it and says when it escalates. Sample data." />

  <DocSection id="set-up" kicker="01" title="Set up schedules and escalation">
   <p>In the cockpit, open <strong>On-call</strong> (<code>/control/on-call</code>).</p>
   <ul className="list-disc space-y-1 pl-5">
    <li><strong>Schedules.</strong> Choose who takes turns, in which order, and how long a shift is (8 or 12 hours, 1 or 3 days, 1 or 2 weeks), from a first handoff, in the schedule&apos;s time zone. Above the schedules, <strong>Next 14 days</strong> walks the escalation policy for critical and high incidents through the coming two weeks, as the schedules, overrides and members stand now, and lists every stretch where a page would reach nobody (for example a shift that belongs to someone who left the workspace, or a rotation that hasn&apos;t started) or would only reach someone at a later step. It is a forecast of the current setup, not a promise that someone answers, and V19 changes nothing on its own. The desktop app shows the same section in Tickets → On-call, and owners and admins get one Needs you item when a page would reach nobody, which opens On-call.</li>
    <li><strong>Overrides.</strong> Someone covers a schedule for a window (a swap or leave), up to 31 days. The newest override covering a moment wins.</li>
    <li><strong>Escalation.</strong> Choose which incident severities page (high and critical by default) and up to 5 steps: step 1 pages right away, each later step after more minutes. Each step pages a schedule&apos;s on-call person or one member. The whole policy can repeat up to 3 more times.</li>
   </ul>
  </DocSection>

  <DocSection id="answer" kicker="02" title="When you are paged">
   <p>A new page shows a notification (&quot;You&apos;re being paged&quot;) even when V19 is in front, a red count on Tickets and the bell, and an item in Home&apos;s Needs you. Any of them opens <strong>Tickets → On-call</strong>. You also get an email at your verified address with the severity, the title, the linked change and an Acknowledge link.</p>
   <p>Press <strong>Acknowledge</strong> to stop escalation. In the email, the link opens a page with a confirm button; only pressing it acknowledges, so mail scanners can&apos;t do it for you. The page closes by itself when the incident is mitigated, resolved or closed in <Link href="/docs/change-requests" className={a}>Tickets</Link>.</p>
  </DocSection>

  <DocSection id="cause" kicker="03" title="The change on every page">
   <p>Every page names what opened the incident: the release, or the deployment run with its repository, branch, commit, environment, who started it, the pull request and the workflow run. Incidents open by hand in Tickets, by themselves when a deployment fails, or when a <Link href="/docs/v19-batch" className={a}>V19 Batch</Link> flow run fails or misses its SLA (the page names the flow, environment, data date and failed tasks, and closes itself when a later run of that flow succeeds; backfills never page), or when a <Link href="/docs/hosting#observe" className={a}>V19 Hosting</Link> alert fires (down, server errors, slow responses, or a failed or missed job; it closes itself when the alert clears), or when <Link href="/docs/watch" className={a}>V19 Watch</Link> acts on a failing release outside guarded production (it closes itself once the service reads healthy again). On a production environment with the <Link href="/docs/watch#production-guard" className={a}>production guard</Link> on, they also open by themselves when V19 Watch fails a service (high) or the error budget burns too fast (high) or too slowly (medium; add medium to the policy&apos;s severities to page for it), and close by themselves when that clears.</p>
  </DocSection>

  <DocSection id="noise" kicker="04" title="Is the paging worth it">
   <p>Owners and admins see <strong>On-call → Noise</strong> in the cockpit: the last 30 days of pages from every source (the <Link href="/docs/watch#production-guard" className={a}>production guard</Link>, failed deployments, failed or late <Link href="/docs/v19-batch" className={a}>V19 Batch</Link> runs, V19 Hosting alerts, failing releases V19 Watch flagged, and incidents a person reported), with how many were answered, how many closed on their own before anyone answered, how many escalated and the median time to answer. A source where most pages closed unanswered is marked <em>mostly unanswered</em>: the signal cleared by itself, so either the alert is too tight or nobody was really on call. Incidents paged three or more times under the same title are listed as paged again and again. Under <strong>Worth a look</strong>, each source gets at most two suggestions built only from its pages, each with a link to where you would make the change: slow error-budget burns that page and clear on their own (take medium out of the policy&apos;s severities), Watch checks that fail and recover (look at the check), failed deployments someone fixed before anyone answered, batch runs that recovered on a later run (look at the flow under Batch flows), reported incidents nobody on call answered (check Schedules), pages that mostly went past the first step, or a slow median answer. The report and its suggestions only describe what happened; V19 never mutes an alert or changes a policy. If V19 can&apos;t read it, the tab says so rather than showing an empty, quiet-looking report.</p>
  </DocSection>

  <DocSection id="limits" kicker="05" title="What it does not do yet">
   <ul className="list-disc space-y-1 pl-5">
    <li>Pages go to the desktop app and email only. No SMS, phone calls or mobile push yet.</li>
    <li>Incidents from PagerDuty or Opsgenie keep paging through those tools, not through V19 On-call.</li>
    <li>Schedules can&apos;t be imported from Opsgenie or PagerDuty yet.</li>
   </ul>
   <p>Every schedule, override, policy and page is in the <Link href="/docs/audit-logs" className={a}>audit log</Link>, and each page keeps its own timeline: triggered, notified, escalated, acknowledged, resolved.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
