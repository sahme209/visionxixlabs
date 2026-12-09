import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "V19 Watch — V19 Documentation",
 description: "HTTPS checks tied to each release, a Healthy, Degraded or Failing verdict, an optional governed rollback and public status pages.",
 alternates: { canonical: "/docs/watch" },
};

const M = "/docs/whats-new/2026-12-05";

export default function WatchDocsPage() {
 return <>
  <DocHeader kicker="Configure delivery" title="V19 Watch: is the new release healthy?"
   summary="Watch runs HTTPS checks against your service and ties every result to the release that was live at the time. It compares each release with the one before, says Healthy, Degraded, Failing or Not enough data yet, and can tell you or roll back when a new release fails." />
  <Callout variant="info" title="An extra option, not a replacement">The monitoring tools you connect in Integrations (Datadog, Grafana, Checkly, New Relic and others) stay the default and keep feeding release health. Watch is for teams with no monitoring tool yet, or who want a release check that V19 runs itself. It does nothing until you add a service.</Callout>
  <DocFigure src={`${M}/cockpit-watch.webp`} width={1600} height={1208} alt="Cockpit Watch page with two services: Payments API healthy with two passing checks, Customer portal failing with a 503 from its health endpoint, and one failing release Watch acted on" caption="Payments API is healthy on its new release; Customer portal&apos;s new release is failing in Staging, so Watch told subscribers. Sample data." />

  <DocSection id="where" kicker="01" title="Where to find it">
   <p>Set it up in the cockpit under <strong>Watch</strong> (<code>/control/watch</code>). A V19 Hosting app also has a <strong>Release health (V19 Watch)</strong> card on its Observability tab that opens Watch with the app filled in. In the desktop app, the release health panel in Deployments shows a <strong>V19 Watch</strong> line for the commit, and Watch verdicts count towards the same Healthy, Investigate or Unhealthy verdict as your connected tools. When a live release turns Failing or Degraded it also appears first under <strong>Needs you</strong> on the Deployments tab and on the top-bar bell, with a background alert; people who can deploy roll it back right there with <strong>Roll back to</strong> the previous commit, and everyone can open it in Watch. The Agent reads the same result when it checks release health.</p>
   <p>The Watch page is a live board. The line at the top counts services by verdict (failing, degraded, waiting for data, healthy) and says when it last read the results; it refreshes every 30 seconds and when you come back to the tab, and says so plainly if it couldn&apos;t refresh. Failing services come first, then degraded ones, so the one that needs you is always at the top.</p>
   <p>Owners and admins add and change services, checks and status pages, run checks and roll back. Everyone in the workspace can read them.</p>
  </DocSection>

  <DocSection id="service" kicker="02" title="Watch a service">
   <p>Choose <strong>Watch a service</strong> and give it a name, the environment and the repository that deploys to it. If it runs on <Link href="/docs/hosting" className="underline underline-offset-2">V19 Hosting</Link>, pick the app too: Watch then also counts real requests, server errors and response times from Hosting traffic. You need an environment first (Governance → Environments), because every result is tied to the release live in that environment.</p>
   <p>Then choose what happens when a new release fails, within a watch window of 10 to 240 minutes after it went live:</p>
   <ul className="list-disc space-y-1 pl-5">
    <li><strong>Show the verdict only.</strong> Nothing else happens.</li>
    <li><strong>Tell us when a release fails.</strong> An audit entry and the <code>deployment.watch_failing</code> webhook, once per release. Subscribe an endpoint in <Link href="/docs/webhooks" className="underline underline-offset-2">Webhooks</Link> to get it in your chat tool or pager.</li>
    <li><strong>Roll back a failing release.</strong> The same, and V19 starts a rollback to the release before, once per release, acting as the person who chose this setting. Their deploy rights are checked again each time, and approvals, change tickets and freezes still apply, so a rollback can wait for an approval or be refused by a gate. Slower responses alone never roll back.</li>
   </ul>
  </DocSection>

  <DocSection id="checks" kicker="03" title="Add checks">
   <p>Each service takes up to 10 checks. A check is a GET or HEAD request to a public <code>https://</code> address, with the status range you expect (200 to 399 by default), optional text the page must contain, a timeout of 1 to 10 seconds, and a schedule of every 5, 15 or 60 minutes. Redirects are not followed. Addresses on private networks, localhost, ports other than the standard one and addresses with a user name or password are refused, including names that later resolve to a private address.</p>
   <p>Checks run from V19&apos;s servers in one US region, so a regional network problem can look like an outage. There are no browser checks or certificate-expiry alerts in Watch yet.</p>
  </DocSection>

  <DocSection id="metric-checks" kicker="04" title="Metric checks: compare your own metrics with the release before">
   <p>Each service takes up to 5 metric checks. A metric check is a query V19 runs against your own monitoring, through the connection you already made in <strong>Integrations → Release signals</strong>: a PromQL query for <strong>Prometheus or Grafana</strong> (Grafana Cloud, Mimir, Thanos and VictoriaMetrics answer the same API), a metric query for <strong>Datadog</strong> (the application key needs the <code>timeseries_query</code> scope), or a Metrics Insights query starting with <code>SELECT</code> for <strong>Amazon CloudWatch</strong> (the same keyless role, also allowed <code>cloudwatch:GetMetricData</code>). V19 only reads; it never changes a dashboard, monitor or alarm.</p>
   <p><strong>Log checks</strong> count matching log lines instead of reading a metric. Choose <strong>Datadog Logs (count)</strong> and write a log search such as <code>service:checkout status:error</code> (the application key also needs <code>logs_read_data</code>), or <strong>CloudWatch Logs (count)</strong> and write up to five log groups, then <code>|</code> and Logs Insights commands, such as <code>/aws/lambda/checkout | filter @message like /ERROR/</code> (the role also needs <code>logs:StartQuery</code>, <code>logs:GetQueryResults</code> and <code>logs:StopQuery</code>). V19 adds its own count, so the commands can&apos;t use <code>stats</code> or <code>limit</code>. It counts matching lines each minute, compares the average a minute like any metric and leaves out the last two minutes, because logs arrive late. A minute with no matching lines counts as 0, so a search that matches nothing always looks fine: check it finds what you expect. A search the provider didn&apos;t finish is not known, never zero.</p>
   <p>The query must return exactly one series (use <code>sum()</code> or <code>avg()</code>); a query returning several is reported, never guessed. You say which way is better (lower for errors and latency, higher for success rate), when it counts as <strong>worse</strong> (20% by default) and when it <strong>fails</strong> (50% by default), and the smallest change that matters in the metric&apos;s own unit.</p>
   <p>Metric checks run every five minutes, only while it matters: while a V19 Hosting gradual rollout of the service is running, and in the service&apos;s window after a release goes live (the soak). Each run compares the metric since the change (the last hour at most, and only once the change is five minutes old) with the same length just before it (at least 30 minutes), averaging each window and needing at least three points in each.</p>
   <ul className="list-disc space-y-1 pl-5">
    <li>A <strong>failing</strong> metric makes the release failing, so Watch acts as you chose: tells you, or starts the governed rollback to the release before.</li>
    <li>During a gradual rollout, a failing metric rolls the canary back when automatic rollback is on; without it, the canary is held where it is and never moved on.</li>
    <li>A metric that is <strong>worse</strong> makes the release degraded. A metric V19 couldn&apos;t read, or with too few points, is shown with the reason and is never counted as fine, nor as a reason to roll back.</li>
    <li>When the metric was 0 before, there is no percentage: it only fails once it changes by more than the smallest change you set, so set one for error counts.</li>
   </ul>
   <p>The metric covers the whole service unless your query selects the new version (for example by a version label), so a canary on 10% of traffic moves a whole-service metric less. A first failing comparison is audited as <code>watch.metric_failing</code>. Switch the metric pass off for everyone with <code>V19_WATCH_METRICS=off</code>.</p>
  </DocSection>

  <DocSection id="verdict" kicker="05" title="How the verdict is decided">
   <p>Watch compares the release that is live now with the one before it:</p>
   <ul className="list-disc space-y-1 pl-5">
    <li><strong>Failing</strong>: a check failed its last two runs, half or more of the runs since the release failed, real traffic has at least 5% server errors (at least 5) and twice the previous release&apos;s rate, or a <a href="#metric-checks">metric check</a> got worse by its failing percentage.</li>
    <li><strong>Degraded</strong>: any failed run, a higher server error rate, or responses at least 1.5 times plus 100 ms slower than the release before.</li>
    <li><strong>Not enough data yet</strong>: fewer than two check runs, fewer than 30 requests and no metric check compared yet. This is never treated as healthy.</li>
    <li><strong>Healthy</strong>: none of the above.</li>
   </ul>
   <p>Under each service, the last five releases sit side by side as tiles, newest first, with the live one marked <strong>Live</strong>. Each tile shows its own verdict from its check runs, how many runs failed, the response time (p95) and when it went live, so a release that broke something stands out next to the one before it. For Hosting traffic, the p95 is worked out from per-minute values, so it is an approximation.</p>
  </DocSection>


  <DocSection id="act" kicker="06" title="Act from the board">
   <p>Each service shows at most one next step, right under its verdict:</p>
   <ul className="list-disc space-y-1 pl-5">
    <li><strong>Roll back to …</strong> when the live release is failing or degraded and there is an earlier release. Confirm with <strong>Yes, roll back</strong>. It runs the same governed rollback as the Rollback buttons elsewhere, acting as you: your deploy rights are checked, and approvals, change tickets and freezes still apply. The answer shows right away (started, waiting for an approval, or refused by a gate and why) and appears under <strong>What Watch did</strong>, marked &quot;by hand&quot;. Once a rollback for a release has started, Watch says so instead of offering a second one, and its own automatic rollback never starts another.</li>
    <li><strong>Add the first check</strong> when a service has none, and <strong>Every check is paused</strong> when all of them are off.</li>
   </ul>
   <p>Every check shows its last day of runs as a small strip: taller marks are slower answers, a full red mark is a failed run, and hovering a mark shows the time, the result and the HTTP status. <strong>Run now</strong> runs the check straight away and shows the result on the same line. It is recorded like a scheduled run, at most once every 30 seconds per check, and never rolls back by itself: the scheduled run judges the release within five minutes.</p>
  </DocSection>
  <DocSection id="status-pages" kicker="07" title="Public status pages">
   <p>Choose <strong>New status page</strong> to publish a page for your customers at <code>/watch/your-name</code>, with a badge at <code>/watch/your-name/badge.svg</code>. It uses the same engine as V19&apos;s own status page: 90 days of daily bars, measured uptime, and &quot;not checked&quot; for hours without a check. It shows service names and status only; addresses, repositories and reasons stay private. Uptime is measured, never promised. An unpublished page can&apos;t be opened.</p>
  </DocSection>

  <DocSection id="api" kicker="08" title="Read the verdict from a pipeline">
   <p><code>GET /api/v1/watch/signal</code> returns one verdict per service, filtered by <code>service</code>, <code>environment</code> or <code>repository</code>. It needs an <Link href="/docs/api-keys" className="underline underline-offset-2">API key</Link> with the <code>release_gate:read</code> scope. The SDKs have it as <code>getWatchSignal</code> (TypeScript and Swift), <code>get_watch_signal</code> (Python) and <code>GetWatchSignal</code> (Go).</p>
   <p>Check results are kept for 90 days. Changes to services, checks and status pages, checks run by hand and rollbacks started from Watch are recorded in the audit log.</p>
  </DocSection>
  <DocSection id="production-guard" kicker="09" title="Production guard: stop bad releases before they go out">
   <p>Monitoring tells you about a problem once customers feel it. The <strong>production guard</strong> turns the habits that keep teams out of incidents into rules V19 enforces. An owner or admin switches it on for a production environment at the top of the Watch page, with a soak time (10 to 1,440 minutes, 30 by default). From then on, every deploy to that environment needs all four:</p>
   <ul className="list-disc space-y-1 pl-5">
    <li><strong>Every release is watched.</strong> The repository has a Watch service here with a check switched on, set to tell you or roll back when a release fails.</li>
    <li><strong>Proven below production first.</strong> The exact commit already deployed successfully to a lower environment (staging, QA and so on) at least the soak time ago, and Watch there is not failing it.</li>
    <li><strong>Never deploy into a fire.</strong> Production is not failing in Watch, not burning its error budget at a paging rate (14.4 times too fast in the last hour, or 6 times too fast over six hours and still in the last hour), and has no open high or critical incident. A deploy that fixes the problem can still go out with a written reason of at least 20 characters; it is recorded as <code>guard.fix_forward</code>.</li>
    <li><strong>Someone is on call.</strong> At least one <Link href="/docs/on-call" className="underline underline-offset-2">on-call rotation</Link> has a person on it. Owners and admins can also make this rule look ahead (<strong>Wait for On-call gaps</strong>, off by default): deploys then wait while the On-call forecast shows a critical or high page reaching nobody at any time in the next 24 hours. Pages that only reach a later step don&apos;t hold anything, and turning it off raises a security alert.</li>
    <li><strong>Before you switch.</strong> Each production environment says what switching the guard on would do to deploys right now (which rules would hold them, or that they could go out), and, once the guard is on, what Wait for On-call gaps would do. It reads the same rules as the real check and changes nothing; every deploy is still checked when it starts.</li>
   </ul>
   <p>Readiness in the desktop app (Deployments, an environment, <strong>Check readiness</strong>) lists the four rules with what holds each one up and what to do next, such as how many more minutes the commit needs in staging. Anything V19 can&apos;t read holds the deploy as <code>guard_unavailable</code>: a guard that opens when its data is missing is not a guard. Rollbacks never pass through the guard, so undoing a release is always one step away, and the audited emergency bypass still works as it does for every other gate.</p>
   <p><strong>Error budgets count themselves.</strong> Every five minutes V19 adds each Watch service&apos;s results to its environment&apos;s error budget, as a service named after it with &quot;(V19 Watch)&quot;: each check run counts once, passing or failing, and when the service has a V19 Hosting app every real request counts too, a 5xx as a failure. You don&apos;t post samples or wire up an API. Switching the guard on gives an environment without an error budget a 99.9% target; an existing target is never changed. Samples a team posts itself through <code>/api/v1/slo/samples</code> still count, under their own service names.</p>
   <p><strong>Every way into production.</strong> The guard holds deploys of <Link href="/docs/hosting" className="underline underline-offset-2">V19 Hosting</Link> apps the same way, from the Deploy button, a push to the environment&apos;s branch and deploy hooks; when it holds one in the cockpit, the Deploy dialog says why and offers the fix-forward box. It also holds deploys that run outside V19 but ask it first: AI agents through the <Link href="/docs/agent-gateway" className="underline underline-offset-2">Agent gateway</Link>, and Azure DevOps, GitLab, Harness and Octopus pipelines waiting on V19. An approved request into a guarded environment waits while production is unhealthy or V19 can&apos;t check (<code>production_guard_holds</code>), and is refused when Watch or on-call is missing (<code>production_guard_refuses</code>), so a waiting pipeline hears no at once. For these deploys V19 doesn&apos;t see the commit or where it ran, so the soak rule isn&apos;t checked; the other three are. To let a fix out while production is unhealthy, the person approving it writes what it fixes in the approval note, at least 20 characters.</p>
   <p><strong>Seen before you deploy.</strong> In the desktop app, Deployments → Deploy tags each guarded production environment (Guard on, Guard holding, Fixes only) and says in one line where the guard stands before you check readiness. Owners and admins also see it in Needs you when the guard holds every deploy because something is missing, such as no Watch service or nobody on call.</p>
   <p><strong>Production problems page a person.</strong> While the guard is on, a failing V19 Watch service, or an error budget spent too fast (2% in an hour) or too slowly (5% over six hours), opens an incident, and <Link href="/docs/on-call" className="underline underline-offset-2">V19 On-call</Link> pages whoever is on call through your escalation policy (a slow burn is a medium incident, so it pages only if the policy includes medium). The incident closes itself when the signal clears, which closes the page too; if someone resolves it while the problem is still there, V19 leaves it closed for six hours. Under Production guard, one line says how the guard&apos;s pages in the last 30 days were handled, and warns when most closed before anyone answered: either nobody is really on call, or the alert isn&apos;t worth waking someone for.</p>
   <p>The guard sits beside the other release gates (approvals, change windows and freezes, the spent error budget) rather than replacing them. Switching it on is recorded as <code>guard.switched_on</code>; switching it off is recorded as <code>guard.switched_off</code> and raises a security alert. Every deploy the guard checks is recorded with the four rules as it saw them, so the commit&apos;s <Link href="/docs/releaseops#evidence-pack" className="underline underline-offset-2">release evidence pack</Link> shows auditors whether the guard let it through, let it through as a stated fix, or held it, and the <Link href="/docs/audit-logs#regulator-pack" className="underline underline-offset-2">regulator evidence pack</Link> counts the guard&apos;s decisions for the whole period. It lowers the chance of a bad release reaching your customers; no rule can promise that none ever will.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
