import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "V19 Batch — V19 Documentation",
 description: "Run governed batch flows on your own V19 Hosting server: approved definitions only, schedules, backfills, retries, late-run alerts and sealed evidence for every run.",
 alternates: { canonical: "/docs/v19-batch" },
};

const M = "/docs/whats-new/2026-12-05";

export default function V19BatchDocsPage() {
 return <>
  <DocHeader kicker="Configure delivery" title="V19 Batch: run batch jobs on V19"
   summary="V19 Batch runs scheduled batch flows (a set of tasks with dependencies) on a V19 Hosting server in your workspace. A flow only runs the exact definition someone else approved, and every run records which version ran and who approved it." />
  <Callout variant="info" title="An extra option beside your scheduler">The schedulers you connect (Airflow, Control-M, Dagster, Prefect, Argo and others) keep working as before; see <Link href="/docs/batch-providers" className="underline underline-offset-2">Batch providers</Link>. Run on V19 is for teams with no scheduler yet, or who want a few jobs governed end to end. A connected scheduler is governed from the outside; a V19 flow is governed from the inside, so nobody can change what runs without an approval.</Callout>
  <DocFigure src={`${M}/cockpit-batch-v19.webp`} width={1600} height={1000} alt="Cockpit Batch flows page with two flows, Nightly ledger reconciliation and Statement PDFs, and one change waiting for approval" caption="Run on V19 lists your flows, their schedule and last run, and the changes waiting for someone else to approve. Sample data." />

  <DocSection id="where" kicker="01" title="Where to find it">
   <p>Daily use is in the desktop app under <strong>Batches → Run on V19</strong>: runs, approvals, Run now, backfills and changes. In the cockpit it has its own page, <strong>Batch flows</strong> (<code>/control/batch</code>, under Build and run beside Hosting, Runners and Watch), for setup from a browser; Airflow and other schedulers have their own page, <strong>Airflow &amp; schedulers</strong>. Connections to other schedulers stay in Apps &amp; Skills.</p>
   <p>Tasks run on a <Link href="/docs/hosting" className="underline underline-offset-2">V19 Hosting</Link> server in your workspace, through the same agent that runs Hosting jobs and <Link href="/docs/runners" className="underline underline-offset-2">V19 Runner</Link> test jobs. The server asks V19 for work, so it needs no open inbound port.</p>
  </DocSection>

  <DocSection id="flow" kicker="02" title="Write a flow">
   <p>A flow is one set of tasks with dependencies, written in the form or as JSON. It names the server, an optional environment (its freezes and approver group then apply), a schedule as 5-field cron (in UTC, or in a time zone you name, such as America/New_York), a container image, an optional time limit in minutes for a run to finish, and how many runs may be active at once. Each task has a command, the tasks it depends on, up to 5 retries, a retry delay and a timeout of up to 6 hours.</p>
   <p>A flow can have up to 30 tasks and 20 environment values. Commands are limited to 4,000 characters. Cycles, unknown dependencies and duplicate task names are refused. Environment values named like credentials are refused: put credentials in <Link href="/docs/secrets" className="underline underline-offset-2">V19 Secrets</Link> and list their names on the flow, and each task gets them for the flow&apos;s environment as it starts, masked in its log.</p>
   <p><strong>Time zones.</strong> A schedule in a time zone runs at that zone&apos;s wall-clock time all year. When clocks go forward, a time in the skipped hour does not run that day; when they go back, a time in the repeated hour runs once. A schedule that runs every hour keeps running every real hour.</p>
  </DocSection>

  <DocSection id="tasks" kicker="02b" title="Shape each task">
   <ul className="list-disc space-y-1 pl-5">
    <li><strong>Its own image.</strong> A task can name its own container image, for example a Spark image for one step and a slim Python image for the rest.</li>
    <li><strong>Its own server.</strong> A task can run on another server of your workspace, for example a large machine for one heavy step. Each task waits for its own server; the flow lists every server it uses, and Needs you says when any of them stops checking in.</li>
    <li><strong>Waiting for data.</strong> A task can wait for something outside V19, such as a file, a table row or an API answer. Its command is a check (for example <code>test -f /data/in.csv</code>); V19 runs it again every 15 seconds to an hour until it exits 0, for up to 24 hours from the first try. A check that says &quot;not yet&quot; is never a failure; only running out of time fails the task. Many checks keep a short record: the first and the latest.</li>
    <li><strong>When it runs.</strong> By default a task runs when every task before it succeeded. A clean-up task runs once they all finished, whatever happened. An on-failure task runs only when one of them failed, and is skipped otherwise. Neither changes the run&apos;s result: a run with a failed task is still failed.</li>
    <li><strong>Values passed on.</strong> A task hands a value to the tasks after it by printing a line <code>##v19-output rows=42</code>. Every task after it, directly or not, reads it as <code>V19_OUT_EXTRACT_ROWS</code> (task name, then value name). Up to 10 values per task, 500 characters each, taken from its final successful attempt and kept in the run&apos;s sealed record.</li>
    <li><strong>Run settings.</strong> A flow can declare up to 10 settings with defaults, such as <code>REGION=us</code>. Run now asks for them; tasks read them as <code>V19_PARAM_REGION</code>. Only the names the approved version declares can be given, so a run is still the approved version, and any value that differs from the default is recorded with the run, in its sealed record and in the audit log.</li>
   </ul>
  </DocSection>

  <DocSection id="approval" kicker="03" title="Changes need someone else's approval">
   <p>Creating or changing a flow opens a change request. It shows the full definition, its SHA-256 digest and what changed: tasks added, removed or changed, the schedule, the image and the time limit. Someone other than the person who asked approves it: an owner or admin, or a member of the environment&apos;s approver group when it has one.</p>
   <p>The owner of a one-person workspace can approve their own change from the desktop app if they signed in within the last 12 hours. That approval is recorded as self-approved, the same rule as deploys.</p>
   <ul className="list-disc space-y-1 pl-5">
    <li>A freeze on the flow&apos;s environment holds approvals and backfills. Scheduled runs of the version already approved keep running.</li>
    <li>A change written against an older version is refused at approval, so nobody approves something out of date.</li>
    <li>Owners and admins can pause and resume a flow straight away, because pausing only makes things safer. Both are recorded in the audit log.</li>
   </ul>
  </DocSection>

  <DocSection id="runs" kicker="04" title="Runs, backfills and retries">
   <DocFigure src={`${M}/cockpit-batch-v19-run.webp`} width={1600} height={1032} alt="Flow detail for Nightly ledger reconciliation: four tasks, recent runs, and a failed run whose reconcile task exited with code 2, with its log and sealed record digest" caption="A failed run shows each task attempt with its exit code and log, and the digest of its sealed record. Sample data." />
   <ul className="list-disc space-y-1 pl-5">
    <li><strong>Scheduled runs.</strong> Each schedule time becomes one run, once.</li>
    <li><strong>Missed schedule times.</strong> After an outage a flow runs only the newest missed time, or each of up to 24 when it is set to run each. The rest are never dropped silently: they wait in Needs you with Run them and Leave them, both audited. Times skipped while a flow was paused never run by themselves.</li>
    <li><strong>Runs after other flows.</strong> A flow can run after up to 5 other flows: once each has succeeded for the same data date, it starts for that date, once. Loops between flows are refused.</li>
    <li><strong>Retry failed tasks.</strong> On a failed or cancelled run, start a new run of the same approved version that re-runs only what didn&apos;t succeed. Tasks that succeeded are carried over with the values they handed on.</li>
    <li><strong>Run now.</strong> Owners, admins and operators can start a run by hand.</li>
    <li><strong>Backfill.</strong> Owners and admins pick a UTC date range. Every schedule time in it, up to 100, becomes a run, oldest first, within the flow&apos;s limit on active runs.</li>
    <li><strong>Dependencies.</strong> A task starts when everything it depends on succeeded. If a task still fails after its retries, the tasks after it don&apos;t run (except clean-up and on-failure tasks).</li>
    <li><strong>Retries.</strong> The wait doubles with each attempt. A server that stops reporting for 3 minutes loses the task, which counts as a failed attempt.</li>
   </ul>
   <p>Each task runs in a fresh container and gets <code>V19_RUN_ID</code>, <code>V19_TASK</code>, <code>V19_ATTEMPT</code>, <code>V19_LOGICAL_DATE</code> and <code>V19_FLOW</code>, so a backfill processes the right day, plus its run settings and the values earlier tasks handed on.</p>
  </DocSection>

  <DocSection id="late-runs" kicker="05" title="Late runs and alerts">
   <p>A scheduled or hand-started run that hasn&apos;t finished within the flow&apos;s time limit after its logical time is marked late and alerts once, whether it is still running or finishes late. Backfills of past days have no time limit. Failed runs and late runs email the workspace&apos;s owners and admins and are written to the audit log.</p>
   <p>They also page whoever is on call through <Link href="/docs/on-call" className="underline underline-offset-2">V19 On-call</Link>: one incident per run, high for production, medium for staging, low elsewhere (one step lower when the run only missed its time limit). The page names the flow, environment, data date and failed tasks, and closes itself when a later run of that flow succeeds for the same or a later date, such as a successful retry. Backfills never page.</p>
  </DocSection>

  <DocSection id="evidence" kicker="06" title="Sealed evidence for every run">
   <p>When a run ends, V19 seals a record of it: the flow version, the definition digest, the approved change and its approver, and every task attempt with its exit code and times. The SHA-256 digest of that record is stored on the run and in the audit event <code>batch.run_finished</code>, so you can show an auditor exactly what ran and who approved it.</p>
  </DocSection>

  <DocSection id="limits" kicker="07" title="What it doesn't do yet">
   <p>V19 Batch runs tasks as containers on your own servers. A task runs on one named server (V19 does not pick a free machine from a pool for you), waiting for data is done by a check command rather than built-in watchers for each kind of storage, runs after other flows start only on their success for the same data date, and missed schedule times are looked back at most 31 days.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
