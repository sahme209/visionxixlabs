import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFooterNav, DocHeader, DocSection, DocFigure } from "@/components/docs/DocPrimitives";
export const metadata: Metadata = {
 title: "Audit evidence — V19 Documentation",
 description: "Read saved decisions, attempts and outcome evidence without confusing approval with external success.",
 alternates: { canonical: "/docs/audit-logs" },
};
export default function AuditLogsPage() {
 return <>
  <DocHeader kicker="Workflow reference · Evidence" title="Read the evidence, not just the status."
   summary="A saved decision, an attempted action and an observed external result answer different questions." />
  <Callout title="Version and coverage">What gets recorded depends on your installed version and the workflow. The audit log is not a certification, and some linked workflows are previews.</Callout>
  <DocFigure src="/docs/cockpit/audit-security.webp" alt="The Audit & security page in the V19 cockpit in a browser" caption="Audit & security in the cockpit (browser), shown for a new sample workspace. Your workspace shows its own records and the controls your role allows." width={1600} height={1000} />
  <DocSection id="desktop-settings" kicker="Desktop" title="View the audit log from desktop Settings">
   <p>In desktop versions with this shortcut, open <strong>Settings → View audit log</strong>. V19 opens the website’s Audit &amp; Security page for the workspace selected in the browser. A current workspace owner or administrator can review organization audit evidence. Check the browser workspace before reviewing records. Desktop and browser sign-in are separate.</p>
   <p>If the shortcut is unavailable in your installed version, sign in to the website and open the <Link href="/control/audit-security">Audit &amp; Security</Link> directly. If the browser fails to open from Settings, retry from the same button or use the website.</p>
  </DocSection>
  <DocSection id="record" kicker="01" title="Review the original record">
   <p>Open the saved request or task using the history and details controls available in that workflow. Keep its original identifier and version. Compare the displayed source, target, proposed change, actor, review decision and timestamps where those fields are available.</p>
   <p>Saved metadata is a limited record kept by V19, not the provider's complete history. A familiar target name, screenshot or status label alone cannot establish which exact change occurred. <Link href="/docs/execution-plans">Understand execution plans</Link> before interpreting their records.</p>
  </DocSection>
  <DocSection id="effects" kicker="02" title="Separate decisions from effects">
   <dl className="space-y-4">
    <div><dt className="font-semibold text-white">Review evidence</dt><dd>Who reviewed which exact saved proposal. Approval is not proof that execution was attempted or succeeded.</dd></div>
    <div><dt className="font-semibold text-white">Attempt evidence</dt><dd>Whether the supported path recorded a claim or submission and its known result. A completed HTTP request is not by itself an external outcome.</dd></div>
    <div><dt className="font-semibold text-white">Outcome evidence</dt><dd>The actual provider observation or readback, its target and observation time. A deployment dispatch does not prove rollback, service health or later availability.</dd></div>
   </dl>
   <p>Record which evidence is missing. An audit entry is not an independent attestation that an organization is compliant. Hash or export utilities, where available, do not establish complete coverage or independent verification.</p>
  </DocSection>
  <DocSection id="uncertain" kicker="03" title="Handle an uncertain result">
   <Callout variant="warning" title="Preserve the original attempt">A timeout does not prove that nothing happened. Do not resend an uncertain or consumed action, edit its history or treat an expired review as current permission.</Callout>
   <p>Use supported read-only history or recovery controls first. Keep the difference between refusal before a write, known failure, confirmed result and unknown outcome. Do not infer absence from a blank field or missing response.</p>
   <p>Recovery is workflow-specific. Reading the result back from the provider can confirm what happened there, but it does not give you permission to act again. Any further action still needs the current checks and a real approval.</p>
   <p><Link href="/docs/troubleshooting">Troubleshoot an uncertain operation</Link> for the next safe inspection step.</p>
  </DocSection>
  <DocSection id="share" kicker="04" title="Share evidence safely">
   <p>Use only the approved support or export path available to your organization. Do not publish tokens, credentials, customer source, private operation identifiers or unredacted screenshots in public URLs or issue comments. Check the target audience and access before sharing.</p>
   <p><Link href="/account/help">Account help (sign-in required)</Link> and the <Link href="/docs/security-model">security model and limitations</Link> explain adjacent boundaries; neither grants an exception to a consumed attempt.</p>
  <p>Owners and admins can download the audit log from <strong>Export audit log</strong> on the Audit &amp; Security page. Choose the last 24 hours, 7, 30 or 90 days and CSV (for spreadsheets) or NDJSON (for log and security tools). The file lists time, action, outcome, actor, subject, correlation ID and source, newest first, up to 10,000 records; it does not include record details. Spreadsheet formulas in a cell are neutralised with a leading apostrophe. Each export is itself recorded in the audit log.</p>
  </DocSection>
  <DocSection id="siem" kicker="05" title="Send the audit log to your SIEM">
   <p>Splunk, Microsoft Sentinel, Datadog, Elastic and other SIEM tools can read the audit log continuously. Create an API key with the read-only <code>audit:read</code> scope under API keys, then point your tool&apos;s HTTP polling input at <code>GET https://visionxixlabs.com/api/v1/audit/events</code> with the key as a bearer token.</p>
   <p>Events come back oldest first, up to 1,000 per call (<code>limit</code>). Each response includes <code>nextCursor</code>: store it and send it back as <code>cursor</code> on the next poll, and you will get every event exactly once, even when many share a timestamp. For a first backfill, pass <code>since</code> with an ISO time. Send <code>Accept: application/x-ndjson</code> for one JSON event per line, which Splunk and Datadog ingest directly; the cursor is then in the <code>X-Next-Cursor</code> header and <code>X-Has-More</code> says whether to poll again straight away. The fields match the export on the Audit &amp; Security page, and detail payloads are never included. The key reads only its own workspace and cannot change anything.</p>
   <pre className="rounded-lg bg-black/40 border border-white/6 p-3 text-[12px] font-mono text-zinc-300 whitespace-pre-wrap wrap-anywhere">{`curl -H "Authorization: Bearer $V19_AUDIT_KEY" -H "Accept: application/x-ndjson" \\
  "https://visionxixlabs.com/api/v1/audit/events?since=2026-11-01T00:00:00Z&limit=1000"`}</pre>
  </DocSection>
  <DocSection id="change-report" kicker="06" title="Give auditors a change-management report">
   <p>Auditors testing change controls (for example SOC 2 CC8.1) first ask for the full list of production changes in the period. In the web cockpit, open <strong>Insights</strong> and use <strong>Change-management report</strong> with a start and end date (up to 366 days). The CSV or JSON lists every recorded deployment with who triggered it, whether a branch policy was enforced, the pull request used as review evidence, the result of each blocking check, any emergency bypass and who authorized it, and the outcome.</p>
   <p>Missing evidence is listed as an exception rather than hidden: <code>no_review_evidence</code>, <code>no_branch_policy</code>, <code>blocking_check_failed</code>, <code>blocking_check_missing</code>, <code>emergency_bypass</code> and <code>deployment_failed</code>. Blocking checks are those configured when you download the report. The file carries a SHA-256 digest of its rows so the auditor can confirm it was not edited. GRC tools can pull the same report with an <code>audit:read</code> key:</p>
   <pre className="rounded-lg bg-black/40 border border-white/6 p-3 text-[12px] font-mono text-zinc-300 whitespace-pre-wrap wrap-anywhere">{`curl -H "Authorization: Bearer $V19_AUDIT_KEY" \
  "https://visionxixlabs.com/api/v1/compliance/change-report?from=2026-10-01&to=2026-12-31&format=csv"`}</pre>
   <p>The report shows what V19 recorded. It does not certify that a control operated effectively; that is the auditor&apos;s judgement.</p>
  </DocSection>
  <DocSection id="access-review" kicker="07" title="Run a user access review">
   <p>Periodic access reviews (for example SOC 2 CC6.2 and CC6.3) ask whether everyone still needs the access they hold. Workspace owners and admins open <strong>Insights</strong> and use <strong>User access review</strong>. The CSV or JSON lists every member with their role, any custom role, when access was granted, their latest recorded activity and a suggestion: <code>keep</code>, <code>revoke</code> (no activity for the chosen number of days, 30 to 365) or <code>investigate</code> (never active since access was granted that long ago).</p>
   <p>Activity means an action recorded in the audit log or a desktop app check-in for this workspace. Browsing in the web app is not recorded, so someone who only reads in the browser shows no activity. The suggestions change nothing: a person decides, then removes access on the <strong>Members</strong> page. Each download is itself recorded in the audit log.</p>
  </DocSection>
  <DocSection id="workspace-export" kicker="08" title="Download all workspace data">
   <p>Workspace owners can download everything V19 holds for the workspace as one JSON file from Control &rarr; Audit &amp; Security: members, environments, approval rules, deployment targets, repositories, checks and their results, deployments, agent requests, imports, purchases, invoices, webhooks, API keys and audit records, up to 5,000 rows per table (the file lists any table that reached that limit). Webhook signing secrets, API key hashes, connector credentials and AI provider keys are never included. The response carries the file&apos;s SHA-256 in <code>X-V19-Export-SHA256</code>, and each download is recorded in the audit log.</p>
   <p>Audit records are kept for as long as the workspace exists. To delete a workspace and its data, contact support from the workspace owner&apos;s account.</p>
  </DocSection>
  <DocSection id="signatures" kicker="09" title="Approvals recorded like signatures">
   <p>Approvals are recorded like signatures: who approved, when, and the reason they gave, which is required. An emergency bypass agreement is recorded as such (<code>release.production_bypass_agreed</code>), and the change-management report names both the person who used the bypass (<code>bypassUsedBy</code>) and the second person who agreed (<code>bypassApprovedBy</code>).</p>
  </DocSection>
  <DocSection id="changes-outside-v19" kicker="10" title="Find production changes made outside V19">
   <p>Many costly outages came from a change that never went through a pipeline: a console edit, a permission change or a pipeline run by hand. V19 can flag these when you send it your cloud or cluster audit log. It sees only the records you deliver; it cannot see changes in systems that do not send their logs.</p>
   <p>First tag each production environment with the account it owns: <code>cloud:aws-ACCOUNT_ID</code>, <code>cloud:azure-SUBSCRIPTION_ID</code>, <code>cloud:gcp-PROJECT_ID</code>, <code>cloud:k8s-CLUSTER_NAME</code>, <code>cloud:cf-CLOUDFLARE_ACCOUNT_ID</code> or <code>cloud:ld-PROJECT_KEY-ENVIRONMENT_KEY</code> (LaunchDarkly). Then name the identities your deployments use with <code>deployer:ROLE_NAME</code> tags. Create an API key with the <code>change:observe</code> scope.</p>
   <p><strong>AWS, no code:</strong> deploy the <a href="/aws/v19-change-watch.yaml">V19 change watch CloudFormation template</a> in each Region you use, including us-east-1 (where IAM reports). It creates an EventBridge rule that sends every successful AWS API call that changes something straight to V19, using your key. AWS only sends these events when the account has a CloudTrail trail that is logging management events; most companies already have one (often an organization trail). If yours doesn't, set the template's CreateTrail option to Yes in one Region; it adds a multi-Region trail and a private bucket whose logs expire after 90 days. On the Changes page, Watched accounts shows any watched account that has sent nothing yet, so a broken feed doesn't look like a quiet account, and a daily check sends a <code>change.watch_silent</code> webhook (and audit entry) when a watched account has sent nothing for 7 days, or nothing a day after you set it up. There is no Lambda to run. EventBridge keeps the key in AWS Secrets Manager, which AWS charges for monthly. To pause, disable the rule.</p>
   <p><strong>Kubernetes, no code:</strong> point the API server&apos;s audit webhook at <code>https://visionxixlabs.com/api/v1/changes/observed?provider=kubernetes_audit&amp;cluster=CLUSTER_NAME</code>, with the key as the user token in its kubeconfig. V19 reads the audit batches as they are.</p>
   <p><strong>Azure, no code:</strong> deploy the <a href="/azure/v19-change-watch.json">V19 change watch ARM template</a> into any resource group of the subscription you want to watch. It creates an Event Grid subscription that sends every successful resource write, delete and action in that subscription to V19, with your key as a secret header. Deploy it once per subscription. To pause, disable the event subscription.</p>
   <p><strong>Google Cloud, no code:</strong> open Cloud Shell and run the <a href="/gcp/v19-change-watch.sh">V19 change watch script</a> with your project ID and your V19 workspace ID (shown on the Changes page): <code>bash v19-change-watch.sh PROJECT_ID WORKSPACE_ID</code>. It creates a Logging sink for the project&apos;s Admin Activity audit log, a Pub/Sub topic, and a push subscription that delivers each change to V19. No V19 API key is stored in Google Cloud: each delivery carries a Google-signed token for a service account in that project, and V19 accepts only that project&apos;s changes. Run it once per project; add <code>--remove</code> to delete everything it created. Pub/Sub and Logging charge by volume.</p>
   <p><strong>Cloudflare, no code:</strong> create a Logpush job for your account&apos;s audit log with an HTTP destination pointing at V19. Cloudflare sends gzipped batches of the account&apos;s audit log, which records configuration changes made in the dashboard or through the API, such as DNS records, firewall rules and Workers. V19 skips views, logins and failed actions, and accepts only the account named in the URL. Run this once per account with a Cloudflare API token that can edit Logpush jobs:</p>
   <pre className="rounded-lg bg-black/40 border border-white/6 p-3 text-[12px] font-mono text-zinc-300 whitespace-pre-wrap wrap-anywhere">{`curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/logpush/jobs" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"v19-change-watch","dataset":"audit_logs_v2","enabled":true,
       "output_options":{"output_type":"ndjson"},
       "destination_conf":"https://visionxixlabs.com/api/v1/changes/observed?provider=cloudflare_audit&account='"$ACCOUNT_ID"'&header_Authorization=Bearer%20'"$V19_OBSERVE_KEY"'"}'`}</pre>
   <p>To pause, disable the job in Cloudflare (Analytics &amp; Logs, Logpush). The V19 key is stored in the job&apos;s destination, so rotate it there if you rotate the key.</p>
   <p><strong>Anything else:</strong> have a small forwarder post the native records, up to 500 per call, to <code>POST https://visionxixlabs.com/api/v1/changes/observed</code> with <code>provider</code> set to <code>aws_cloudtrail</code>, <code>azure_activity</code>, <code>gcp_audit</code>, <code>launchdarkly_audit</code>, <code>cloudflare_audit</code> or <code>kubernetes_audit</code> (Kubernetes also needs <code>cluster</code>). Reads and failed calls are ignored, and sending the same records twice is safe.</p>
   <pre className="rounded-lg bg-black/40 border border-white/6 p-3 text-[12px] font-mono text-zinc-300 whitespace-pre-wrap wrap-anywhere">{`curl -X POST -H "Authorization: Bearer $V19_OBSERVE_KEY" -H "Content-Type: application/json" \
  -d '{"provider":"aws_cloudtrail","records":[ ...CloudTrail records... ]}' \
  "https://visionxixlabs.com/api/v1/changes/observed"`}</pre>
   <p>A change counts as explained when a V19 change names the identity that made it, or when a deployment identity made it while a V19 deployment was running (from 5 minutes before it started to 30 minutes after it ended). Anything else is listed as unexplained on the <Link href="/control/changes">Changes</Link> page with the reason, counted for the last 30 days, recorded in the audit log as <code>change.bypass_detected</code> and sent to your webhooks. Read the list with <code>GET /api/v1/changes/observed?unexplained=true</code>.</p>
   <p>Start in this watching mode before you gate anything: the list shows which routes into production skip your pipeline today.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
