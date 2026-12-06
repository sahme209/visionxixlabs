import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocHeader, DocSection, DocVideo } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Changes: production changes nobody approved — V19 Documentation",
 description: "The Changes page shows every production change your cloud audit logs reported next to what V19 approved, flags the ones nobody approved, and records who reviewed them.",
 alternates: { canonical: "/docs/changes" },
};

const M = "/docs/whats-new/2026-12-05";

export default function ChangesDocsPage() {
 return <>
  <DocHeader kicker="Ship changes" title="Changes: what happened in production, next to what was approved."
   summary="Changes lines up every production change your cloud and cluster audit logs report with the deployments and governed changes that went through V19. A change nothing explains is a change nobody approved. It stays flagged until an owner or admin reviews it." />

  <DocSection id="where" kicker="01" title="Where to find it">
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>Desktop app: the <strong>Changes</strong> tab, right after Tickets (⌘3 on Mac, Ctrl+3 on Windows and Linux).</li>
    <li>Cockpit: <Link href="/control/changes">Changes</Link> in the top tabs.</li>
   </ul>
   <p>Everyone who can see production changes can read the page. Owners and admins record reviews. Unreviewed changes count on the tab, in the bell, in ⌘K and as an alert. If V19 can&apos;t read them, the count shows as unknown, never as 0.</p>
   <Callout variant="info" title="V19 only sees what you send it">The page is built from the audit logs you deliver (AWS CloudTrail, Azure Activity Log, Google Cloud, Kubernetes, Cloudflare, LaunchDarkly and others). It can&apos;t see changes in systems that don&apos;t send their logs. Setting up each feed takes a few minutes: <Link href="/docs/audit-logs#changes-outside-v19">Find production changes made outside V19</Link>.</Callout>
  </DocSection>

  <DocSection id="ground-truth" kicker="02" title="The picture: Ground truth">
   <p>The top of the page draws the last 30 days as one picture. Each audit log is a line across the top, with a point for every change it reported, at the time it happened. Deployments and governed changes that went through V19 sit on the track at the bottom. The gate between them stands for your checks and approvals.</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li><strong>A line through the gate</strong>: a V19 deployment or governed change explains this change.</li>
    <li><strong>A red point with a loose, dashed stub</strong>: nobody approved it. It pulses until someone reviews it and stays red afterwards, because a review is not an approval.</li>
    <li><strong>A dotted stub that stops under the gate</strong>: someone asked and the gate refused. The reason sits beside it when there is room.</li>
    <li><strong>A line that stops just above the gate</strong>: a health check halted it, or it failed or was rolled back.</li>
    <li><strong>A ring on the gate</strong>: waiting for approval.</li>
    <li><strong>A line that turns dotted</strong>: that audit log went silent after its last change, or never sent anything.</li>
   </ul>
   <DocFigure src={`${M}/desktop-changes-ground-truth.webp`} width={1600} height={800} alt="Ground truth picture with four audit logs, the gate and the approved track" caption="Northwind Bank&apos;s sample month: 14 changes tied to an approval, 3 nobody approved, 3 refused at the gate and two watches gone silent." />
   <p>Select a point to read who changed what in the strip under the picture. Points are keyboard buttons. On a change nobody approved, <strong>Review this change</strong> takes you to the review form. The picture shows up to six audit logs, busiest first. The page reads the newest 50 changes; when the period had more, the legend says so. The lists under the picture hold the same records, and the picture is hidden when there is nothing to draw.</p>
  </DocSection>

  <DocSection id="blast-field" kicker="03" title="Staged changes: Blast field">
   <p>A production change rolled out in steps (a feature flag, a config value or a staged deploy) shows as a field of dots under <strong>Governed changes</strong>, where 25% of the dots is 25% of the fleet. Green dots run the change on a stage that finished its bake time. Blue dots are the newest stage, still baking, with an arc showing how far through the bake it is. Red dots are a stage its health check halted, rolled back or failed. An outlined stage was asked for but isn&apos;t applied yet, and a dotted ring is a stage the gate refused, with the reason beside it.</p>
   <DocFigure src={`${M}/desktop-changes-blast-field.webp`} width={1600} height={530} alt="Blast field for payments.instant-refunds running on 25% of the fleet" caption="Instant refunds: the first 50% stage was refused as too wide, 5% baked, 25% is baking and can widen at 07:52 PM. Sample data." />
   <p>The headline says how much of the fleet runs the change and when it can widen; the footer states the rule for this environment. With several staged changes, tabs switch between the four most recent. The picture decides nothing: the gate still does.</p>
  </DocSection>

  <DocSection id="review" kicker="04" title="Review a change nobody approved">
   <p>The summary above the lists gives the 30-day counts: unexplained, seen in audit logs, refused at a gate and halted by a health check. For each unexplained change, write what you found (for example &quot;approved hotfix, ticket CHG-1182&quot;) and choose <strong>Mark reviewed</strong>. The review is recorded in the audit log with your name. The change still counts as unexplained, because a review is not a deploy.</p>
   <p>In the cockpit, the summary cards are links to the list behind each number, and the list has three tabs: <strong>Seen in audit logs</strong>, <strong>Governed changes</strong> and <strong>Watched accounts</strong>. Changes nobody approved and nobody reviewed come first. The bell, the tab count and <strong>Needs you</strong> in ⌘K open this page on the first change still waiting, with its note box ready, and the counts drop as soon as you mark it reviewed.</p>
   <DocFigure src={`${M}/cockpit-changes-review.webp`} width={1600} height={1000} alt="Cockpit Changes page with two unreviewed changes, each with a note box and Mark reviewed, and one reviewed change" caption="Two changes waiting for a review, and Sam Okafor&apos;s firewall change already reviewed with its reason. Sample data." />
   <DocVideo src={`${M}/desktop-production-changes.mp4`} poster={`${M}/desktop-production-changes-poster.webp`} label="Recording a review of an unexplained production database change in the desktop app" caption="Recording a review for a database change made outside V19, then checking the watched accounts." />
  </DocSection>

  <DocSection id="watched-accounts" kicker="05" title="Watched accounts">
   <p><strong>Watched accounts</strong> lists each production account V19 expects to hear from and when it last sent a change. An account that has sent nothing recently, or nothing at all, is called out, because a silent feed looks just like a safe account. A daily check also sends the <code>change.watch_silent</code> webhook and writes an audit entry when a watched account goes quiet. See <Link href="/docs/webhooks">Webhooks</Link>.</p>
  </DocSection>

  <DocSection id="what-counts" kicker="06" title="What counts as explained">
   <p>A change counts as explained when a V19 change names the identity that made it, or when a deployment identity (one you named with a <code>deployer:</code> tag) made it while a V19 deployment was running, from 5 minutes before it started to 30 minutes after it ended. Anything else is unexplained: it is listed with the reason, recorded in the audit log as <code>change.bypass_detected</code> and sent to your webhooks. Read the list with <code>GET /api/v1/changes/observed?unexplained=true</code>. How to tag environments with the accounts they own is in the <Link href="/docs/audit-logs#changes-outside-v19">audit logs guide</Link>.</p>
   <p>Start in this watching mode before you gate anything: the list shows which routes into production skip your pipeline today. For alerts on sensitive changes, such as IAM or firewall edits, owners and admins use Cockpit → Settings → Security → Security alerts.</p>
  </DocSection>

  <DocFooterNav />
 </>;
}
