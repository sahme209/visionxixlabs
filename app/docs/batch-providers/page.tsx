import type { Metadata } from "next";
import { Callout, DocFooterNav, DocHeader, DocSection, DocFigure } from "@/components/docs/DocPrimitives";
export const metadata: Metadata = {
 title: "Batch schedulers — V19 Documentation",
 description: "Connect Control-M, Databricks, Kubernetes CronJobs, Prefect, Dagster or Argo Workflows beside Airflow, then run, pause and follow jobs from Batches with a recorded reason.",
 alternates: { canonical: "/docs/batch-providers" },
};
export default function BatchProvidersDocsPage() {
 return <>
  <DocHeader kicker="Integrations · Batches" title="Batch schedulers beside Airflow."
   summary="Connect the schedulers your teams already run. V19 lists their jobs and runs, and, when you allow it, starts, pauses and resumes jobs with a reason that is recorded before the scheduler is called." />
  <Callout title="Availability">Prefect, Dagster, Argo Workflows and Kubernetes CronJobs were tested against self-hosted instances (listing, run now, pause and resume); they have not yet been tested against a customer’s cloud account. Control-M and Databricks are preview: built to the vendors’ published APIs and not yet tested against a real account. Airflow keeps its own Airflow tab.</Callout>
  <DocFigure src="/docs/desktop/batches.webp" alt="The Batches view in the V19 desktop app" caption="Batches with declared Airflow runs, shown with sample data." />
  <DocSection id="connect" kicker="01" title="Connect a scheduler">
   <p>In the desktop app open <strong>Apps &amp; Skills → Batch schedulers</strong>. Enter the API address and a token. Argo Workflows and Kubernetes also need the one namespace to use; Kubernetes can take your cluster’s CA certificate. Choose <strong>Connect</strong>.</p>
   <p>Connections are read-only unless someone who can manage connections ticks <strong>Allow run now, pause and resume from Batches</strong> (this also allows stopping a run). V19 checks the token with one small read, then stores it encrypted for your workspace. The token is never shown again or sent back to the app.</p>
  </DocSection>
  <DocSection id="urls" kicker="02" title="Accepted addresses and tokens">
   <dl className="space-y-4 wrap-anywhere">
    <div><dt className="font-semibold text-white">Control-M</dt><dd>The Automation API, <code>https://your-host:8443/automation-api</code>, with an API key (sent as <code>x-api-key</code>). Use a key whose role can view and order the folders V19 should run.</dd></div>
    <div><dt className="font-semibold text-white">Databricks</dt><dd>The workspace address, <code>https://adb-….azuredatabricks.net</code> or <code>https://….cloud.databricks.com</code>, with a token for a service principal that has Can Manage Run on the jobs.</dd></div>
    <div><dt className="font-semibold text-white">Kubernetes CronJobs</dt><dd>The API server address, one namespace and a service-account token. The role needs get and list on cronjobs and jobs; to allow actions, also create on jobs and patch on cronjobs.</dd></div>
    <div><dt className="font-semibold text-white">Prefect</dt><dd>Prefect Cloud <code>https://api.prefect.cloud/api/accounts/…/workspaces/…</code>, or a self-hosted <code>https://…/api</code>.</dd></div>
    <div><dt className="font-semibold text-white">Dagster</dt><dd>Dagster+ <code>https://your-org.dagster.cloud/deployment</code>, or a self-hosted root.</dd></div>
    <div><dt className="font-semibold text-white">Argo Workflows</dt><dd>The Argo Server address and one namespace.</dd></div>
   </dl>
   <p>Every address must be public HTTPS. In-cluster and private addresses are refused, including ones that only resolve to a private address.</p>
  </DocSection>
  <DocSection id="run" kicker="03" title="Run, pause, resume and stop">
   <p>Open <strong>Batches → Other schedulers</strong>. Jobs on every connected scheduler whose latest run failed, or ended with an outcome nobody could confirm, are listed first under <strong>Needs attention</strong>, with <strong>Run again</strong> beside them. Below, each scheduler’s jobs are sorted the same way and show their latest run (“Failed 2 h ago”, “Running for 4m 12s”, “No recent run”). V19 reads the latest runs once with the job list; if that read fails, the jobs still show and no run state is claimed. Control-M times are shown in the scheduler’s own time, never converted. The board refreshes every minute while you look, and says when it was last read. Choose a job to see a strip of its last runs, oldest to newest, and how long each took.</p>
   <p> <strong>Run now</strong> starts one run; pause and resume use the scheduler’s own words (Hold and Free on Control-M, Suspend and Resume on Kubernetes and Argo cron workflows, Stop and Start schedule on Dagster).</p>
   <p id="stop"><strong>Stop</strong> appears beside each run that is running or waiting when you open a job. V19 first checks that the run belongs to that job and hasn’t finished, then asks the scheduler to stop it the scheduler’s own way: Prefect moves the flow run to Cancelling, Dagster terminates it, Argo stops the workflow (its exit handlers still run), Control-M kills the job run, Databricks cancels the run, and Kubernetes suspends the Job so its pods end while the Job and its history stay. Work the run already did is not undone and the schedule is unchanged. V19 says the scheduler accepted the stop; the run can take a moment to end, so the runs refresh a few seconds later. Stopping is only seen working in automated tests so far, not against a live scheduler.</p>
   <p>Each action asks for a reason and needs run permission on your desktop session. V19 writes the request to the audit trail first; if that record can’t be written, nothing is sent. The outcome (done, refused, failed or unknown) is added to the same record under <strong>Recent actions</strong>. Workspaces enrolled in Governance refuse these actions until execution coverage is available.</p>
  </DocSection>
  <DocSection id="paged" kicker="04" title="Get paged when a job fails">
   <p>The board only shows a failure while someone has the app open. To hear about it at any hour, tick <strong>Page On-call when a job fails</strong> when you connect the scheduler (reconnect to change it). V19 then reads that scheduler every 5 minutes. A job whose latest run failed in the last 6 hours opens one incident in <strong>Tickets</strong>, and <a href="/docs/on-call">V19 On-call</a> pages whoever is on call by your escalation policy. These incidents are medium severity, because V19 can’t tell which environment an outside job belongs to; a policy that pages only for high severity will not page for them.</p>
   <p>A job that keeps failing is one incident, not one per run. V19 resolves the incident when the job’s latest run succeeds, and the page closes. If the scheduler can’t be read, V19 opens and resolves nothing. An incident a person closed is never reopened for the same run. At most five incidents open per scheduler in one check, so a scheduler-wide outage is not a page storm. Control-M reports times without a time zone, so V19 can’t tell how old a Control-M failure is and treats it as new the first time it sees it. The check only reads: it never runs, pauses or changes a job.</p>
  </DocSection>
  <DocSection id="agent" kicker="05" title="What the Agent can read">
   <p>For Prefect, Dagster and Argo Workflows, the Automation Agent and the Batches diagnostics skill can list jobs and read recent runs, up to 20 entries from the first page. The Agent never starts, pauses or resumes jobs; only a person does, from Batches. Logs, parameters, artifacts and secrets are never read.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
