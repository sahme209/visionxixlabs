import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Status page notifications — V19 Documentation",
 description: "Hear about V19 incidents and maintenance by email, webhook, feed or badge, and choose which components you hear about.",
 alternates: { canonical: "/docs/status-notifications" },
};

const M = "/docs/whats-new/2026-12-05";

export default function StatusNotificationsDocsPage() {
 return <>
  <DocHeader kicker="Reference" title="Hear about V19's own status."
   summary="The status page at /status shows V19's components, the last 90 days and past incidents. Incidents open, update and resolve on their own from an hourly check, and maintenance windows start and finish on schedule. You can follow both by email, webhook, feed or badge." />

  <DocSection id="email" kicker="01" title="Get incident and maintenance emails">
   <p>Enter your address under <strong>Subscribe and embed → Incident emails</strong> on the <Link href="/status">status page</Link>. V19 sends a confirmation link first; nothing else arrives until you open it. After that you get an email when an incident opens, when it gets an update and when it is resolved, whether V19 opened it automatically or a person published it.</p>
   <p>Scheduled maintenance sends an email when it is announced, about an hour before it starts (skipped when it was announced inside that hour), when it starts and when it completes or is cancelled.</p>
   <DocFigure src={`${M}/status-subscribe.webp`} width={1600} height={556} alt="The Subscribe and embed section of the V19 status page" caption="Email, Atom feed, JSON and badge options on the status page." />
  </DocSection>

  <DocSection id="components" kicker="02" title="Choose which components you hear about">
   <p>Every status email ends with a link to your email settings. There you tick the components you care about, such as Billing or AI models, and choose <strong>Save choices</strong>. You then only get incidents and maintenance that name one of them. Notices that name no component, such as a broad outage, still go to every subscriber. Ticking none or all of them means every component.</p>
   <p>Opening the settings page changes nothing. <strong>Unsubscribe from everything</strong> stops all status emails at once, and every email also has a one-click unsubscribe link. Saving your choices never re-subscribes an address that left; that needs a fresh confirmation from the status page.</p>
   <DocFigure src={`${M}/status-prefs.webp`} width={1024} height={1180} alt="Status email settings with two components ticked" caption="A subscriber who picked two components. The link in each email is the only way in; there is no password." />
  </DocSection>

  <DocSection id="webhooks" kicker="03" title="Send status events to your pager or chat">
   <p>Workspaces can receive V19&apos;s status as <Link href="/docs/webhooks">webhooks</Link> on the endpoints they already have. On <strong>Control → Webhooks</strong>, subscribe an endpoint to the events under <strong>V19 status</strong>:</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-400">
    <li><code>status.incident_updated</code>: an incident opened, got an update or was resolved.</li>
    <li><code>status.maintenance_updated</code>: a maintenance window was scheduled, is an hour away, started, completed or was cancelled.</li>
   </ul>
   <p>The payload carries the same facts as the email and a link to the public incident or maintenance page. Endpoints subscribed to all events (<code>*</code>) receive them too. Delivery uses the usual signing, retries and automatic switch-off, so a slow endpoint never delays the status page. Point the endpoint at a Slack, Discord or Google Chat incoming webhook to get a short message in that channel instead of JSON.</p>
  </DocSection>

  <DocSection id="feeds" kicker="04" title="Follow with a feed, JSON, a spreadsheet or a badge">
   <ul className="list-disc space-y-1 pl-5 text-zinc-400">
    <li><Link href="/status/feed.xml">/status/feed.xml</Link>: an Atom feed of incidents and updates for a feed reader or a Slack or Teams feed app.</li>
    <li><Link href="/api/status">/api/status</Link>: the same report as the page, as JSON, for your monitoring.</li>
    <li><Link href="/status/api/v2/summary.json">/status/api/v2/summary.json</Link> and <Link href="/status/api/v2/status.json">/status/api/v2/status.json</Link>: the status in the Statuspage v2 JSON format that many status aggregators, chat apps and vendor-monitoring tools already read. Any site may fetch them, and they refresh every 60 seconds. The format has no &quot;unknown&quot;, so a check that could not run is reported as <code>degraded_performance</code> with &quot;Could not be checked&quot;, never as operational.</li>
    <li>Also in the Statuspage v2 format: <Link href="/status/api/v2/components.json">components.json</Link>, <Link href="/status/api/v2/incidents/unresolved.json">incidents/unresolved.json</Link>, <Link href="/status/api/v2/incidents.json">incidents.json</Link>, and <Link href="/status/api/v2/scheduled-maintenances.json">scheduled-maintenances.json</Link> with its <code>upcoming</code> and <code>active</code> lists. They are built from the same load as <code>summary.json</code> and the page, so they agree. Resolved incidents and completed maintenance appear only in the recent lists (up to 50, newest first), and cancelled maintenance is never listed.</li>
    <li>Every Statuspage v2 answer carries an <code>ETag</code>. Send it back in <code>If-None-Match</code> and V19 answers <code>304 Not Modified</code> with no body while nothing changed except the time of the check, so polling every minute costs almost nothing; the full feed comes back as soon as any status, incident, update or maintenance window changes. The tag is worked out from the feed built for that request, so a 304 is never an old answer.</li>
    <li>If V19 cannot read its incident list or its maintenance list for a moment, it never answers with an empty list that could be missing an open incident: <code>incidents.json</code> and <code>incidents/unresolved.json</code>, or the three maintenance lists, answer <code>503</code> with RFC 9457 problem details (<code>application/problem+json</code>) and <code>Retry-After: 60</code>, never cached and never a <code>304</code>. <code>summary.json</code>, <code>status.json</code> and <code>components.json</code> still answer with the component checks, and the overall status is lowered to <code>minor</code> (&quot;Status unknown: incidents could not be read&quot;) rather than reported as all operational.</li>
    <li><Link href="/status/api/v2/openapi.json">/status/api/v2/openapi.json</Link>: an OpenAPI 3.1 description of all eight Statuspage v2 endpoints, with the exact fields and allowed values of each answer and the <code>ETag</code>/<code>304</code> rules, so you can generate a typed client or check what you receive. Each endpoint points to it in a <code>Link: rel=&quot;service-desc&quot;</code> header. It is checked against the real answers in V19&apos;s own tests, so a field that changes fails the build rather than drifting. It describes the format only; it promises no uptime.</li>
    <li>The Atom feed, the maintenance calendar (<code>maintenance.ics</code>) and both badges (<code>badge.svg</code>, <code>uptime.svg</code>) work the same way: each answer has an <code>ETag</code> of exactly what was sent, and a reader, calendar app or image cache that sends it back gets <code>304 Not Modified</code> until something in it changes.</li>
    <li>Many feed readers ask with <code>If-Modified-Since</code> instead of an ETag. The Atom feed also sends <code>Last-Modified</code>: the newest change to any incident it lists, an update included, which is also the feed&apos;s own <code>&lt;updated&gt;</code>. A reader that sends that date back gets <code>304</code> until an incident changes. When a request carries both, the <code>ETag</code> decides, as HTTP requires. The maintenance calendar sends no <code>Last-Modified</code> on purpose: a finished window leaves it after 30 days without any newer date, so only its <code>ETag</code> is exact.</li>
    <li>A web page on another site can read the Statuspage v2 endpoints, their OpenAPI description, the Atom feed and the maintenance calendar from the browser, including with <code>If-None-Match</code> or <code>If-Modified-Since</code>: V19 answers the browser&apos;s <code>OPTIONS</code> preflight allowing those two headers for <code>GET</code> and <code>HEAD</code> only, with no cookies or credentials, so a status widget gets the same <code>304</code>s as a server-side poller.</li>
    <li><Link href="/status/history.csv">/status/history.csv</Link>: the 90 daily bars from the status page as a spreadsheet, newest first, overall and for each counted component. Hours that have happened, hours checked, hours checked and operational, and hours not checked are separate columns, so a day with no checks never reads as a good day. Today counts only the hours so far. A script that downloads it again with the <code>ETag</code> in <code>If-None-Match</code> gets <code>304 Not Modified</code> until a figure changes (today&apos;s row moves every hour).</li>
    <li><Link href="/status/incidents.csv">/status/incidents.csv</Link>: every public incident that started in the last 12 months, newest first, with impact, components, whether an automatic check or the V19 team opened it, start and resolve times in UTC, duration in minutes, current status, number of updates, how many minutes after the start the first public update went out (No update yet when none has) and a link. An incident still open says Still open and has no duration. If the list cannot be read, the download fails instead of returning an empty file. Each incident's own page also says whether an automatic check or the V19 team opened it and how long after the start the first public update was posted. Add <code>?since=YYYY-MM-DD</code> to keep only incidents that started on or after that day, for example the date of your last vendor review; it still never reaches back further than 12 months, and a date in any other form is refused rather than ignored. It carries an <code>ETag</code> too, so a scheduled review script gets <code>304</code> until an incident is opened, updated or resolved. Neither CSV sends <code>Last-Modified</code>: rows leave the window as days pass without any newer change time, so only the <code>ETag</code> is exact.</li>
    <li><Link href="/status/badge.svg">/status/badge.svg</Link>: a small badge for a README or wiki, with a Markdown and HTML snippet on the status page.</li>
    <li><Link href="/status/uptime.svg">/status/uptime.svg</Link>: an uptime badge with the measured share of hours checked and operational over 7, 30 or 90 days (<code>?days=</code>, default 30), overall or for one component (<code>?component=</code>). Grey, because it is a measurement, not a promise; it says "no data" rather than guessing, and "since" the first check while checks cover less than the window.</li>
   </ul>
   <Callout variant="info" title="No uptime promise">The status page reports what V19 measured. V19 offers no uptime or support SLA, and the 90-day history shows only hours that were actually checked. Each counted component shows its own 7, 30 and 90-day share of hours checked and operational; a window with no checks says &quot;no data&quot;. Hours before checks began are left out, so until checks cover 30 or 90 days the page shows a figure &quot;since&quot; the first check instead; every unchecked hour after that still counts against uptime.</Callout>
  </DocSection>
  <DocFooterNav />
 </>;
}
