import type { Metadata } from "next";
import { Callout, DocFooterNav, DocHeader, DocSection, DocFigure } from "@/components/docs/DocPrimitives";
export const metadata: Metadata = {
 title: "API keys — V19 Documentation",
 description: "Create, rotate and revoke scoped, expiring workspace API keys for agents and CI.",
 alternates: { canonical: "/docs/api-keys" },
};
export default function ApiKeysDocsPage() {
 return <>
  <DocHeader kicker="Workspace · Security" title="Create a scoped, expiring key."
   summary="Owners and admins manage keys on Control → API keys, or in the desktop app under Settings → API keys. Keys get only the permissions you tick, from reading status to requesting governed deployments." />
  <DocFigure src="/docs/cockpit/api-keys.webp" alt="The API keys page in the V19 cockpit in a browser" caption="API keys in the cockpit (browser), shown for a new sample workspace. Your workspace shows its own records and the controls your role allows." width={1600} height={1000} />
  <DocSection id="create" kicker="01" title="Create a key">
   <p>Name the key, choose its permissions and choose when it expires (7 to 90 days). Permissions are grouped by job:</p>
   <ul>
    <li><strong>Approvals and policy:</strong> request approvals and report outcomes, check policy and read approval status, propose policy changes (a different admin approves them in Governance).</li>
    <li><strong>Read:</strong> pipeline runs and environment variables, the release gate, webhook endpoints, configuration as code, certificates and their expiry, and the audit log.</li>
    <li><strong>CI and deployments:</strong> report deployment check results, request governed deployments (every gate still applies), report deployment outputs and read the previous stage&apos;s, tag deployments and add notes.</li>
    <li><strong>Changes outside code:</strong> record change ticket approvals, submit config, flag, policy, database and IAM changes through the gates, and deliver cloud and cluster audit records for bypass detection.</li>
    <li><strong>Operations:</strong> start a deployment freeze (only owners and admins can end one early), report SLO request counts, and ask to run a runbook from an alert or script (a person always approves the run).</li>
    <li><strong>Owners and admins only:</strong> stream the audit log, set config contracts, reset an error budget with a reason, manage tracked certificates, manage deployment status badges, and provision users with SCIM.</li>
   </ul>
   <p>Wildcard, trigger and admin permissions are not available here.</p>
   <p>To release without the desktop app, choose <strong>Release agent preset</strong>. It fills in a 90-day key that can request deployments and add notes. Its deployments run as you through every gate, and you can&apos;t approve them yourself.</p>
   <p>Optionally limit where the key can be used: enter up to 20 IP addresses or CIDR ranges (for example <code>203.0.113.0/24</code> or <code>2001:db8::/48</code>) under <strong>Allowed IP ranges</strong>. A request from any other address is refused with <code>ip_not_allowed</code> and recorded in the audit log. Leave it empty to allow any address. Ranges broader than /8 (IPv4) or /16 (IPv6) are not accepted.</p>
   <p>An administrator can also sign in to the desktop app with a key when no one can pair a desktop (Sign in with an administrator key). That key needs <code>release_gate:read</code>, plus <code>pipeline:read</code> for workflow screens and <code>governance:read</code> for approvals. If a permission is missing, the sign-in screen says which one. A recovery session acts as the workspace, not a person, so screens that need a paired person (people, approvals, deployments and settings) stay unavailable.</p>
   <Callout variant="warning" title="Copy it once">The full key is shown once. V19 stores only a hash and a short prefix, so it cannot show the key again.</Callout>
  </DocSection>
  <DocSection id="duties" kicker="02" title="Separation of duties">
   <p>The person who creates a key is recorded. Its creator can&apos;t approve deployments requested with that key. Agent gateway requests made with the key must be decided by another owner or admin. The one exception is a workspace with a single owner or admin whose team hasn&apos;t changed in the last 24 hours: that person may decide, and the audit log marks the decision as theirs.</p>
  </DocSection>
  <DocSection id="revoke" kicker="03" title="Revoke a key">
   <p>Revoke a key from the list as soon as it may have been exposed or is no longer needed. Revocation takes effect immediately and is recorded in the audit log. A workspace can hold up to 20 active keys.</p>
  </DocSection>
  <DocSection id="rotate" kicker="04" title="Rotate a key before it expires">
   <p>Keys always expire, so a pipeline stops working the day its key runs out. Fourteen days before a key expires, every verified owner and admin gets one email listing the keys about to stop, with when each was last used, and the <code>api_key.expiring</code> webhook fires for each key. The key list says the same thing next to the key, and marks keys nobody has used for 30 days so you can revoke what isn&apos;t needed.</p>
   <p>To replace a key, choose <strong>Rotate</strong> on it, in the cockpit&apos;s API keys page or in the desktop app under Settings &rarr; API keys, and pick when the old key stops: after one day, after seven days, or now. V19 makes a new key with the same name, permissions, environment and IP ranges, lasting as long as the original was given, and shows its secret once. Put the new secret where the old one is used before the overlap ends; the old key never works past its own expiry. Rotating with the old key stopping now also cancels anything an agent asked for with it that hasn&apos;t started, as revoking does.</p>
   <p id="lifelines"><strong>Key lifelines.</strong> Above the key list (in the cockpit and in the desktop app), every key is drawn as a line on one timeline, from the day it was made to the day it stops working, with a marker for today. The part already lived is thin, the part still to come is thick, and a small diamond marks the last time it was used. Keys that stop soonest are at the top; a key that stops within 14 days turns yellow, within 3 days red. A rotated key turns dotted for the overlap it still has, and keys that were revoked or ran out in the last two weeks stay on the timeline in grey. Above the timeline, the keys that need someone are listed most urgent first, each with one button: <em>Rotate it</em> for a key about to stop, <em>Revoke it</em> for a key nobody has used in 30 days. The buttons open the same Rotate and Revoke steps as the list, so nothing happens without your confirmation. Click a line for its close-up: made, last used, rotated and when it stops, to the second.</p>
   <p id="scope-use"><strong>Permissions a key actually uses.</strong> Each call made with a key records the permission that call needed. Next to every active key at least 30 days old, the list says which of its permissions its calls needed in the last 90 days, for example &ldquo;Its calls in the last 90 days needed 2 permissions: read pipeline runs, report deployment check results. No recorded use of request governed deployments.&rdquo; A key that holds more than it uses is also listed above the timeline with <em>Narrow it</em>. Choosing it (or <em>Rotate with only these</em>) opens the Rotate step with &ldquo;Give the new key only what its calls needed&rdquo; ticked, so the replacement gets just those permissions. Rotation can only take permissions away, never add one. No recorded use in 90 days is not proof a permission is never needed: a job that runs less often than that would lose access, so keep an overlap and you can switch back to the old key. Keys under 30 days old, keys with no calls yet, and any time the call records can&apos;t be read are never judged.</p>
   <p id="key-sources"><strong>Where a key is called from.</strong> Each call also records the address it came from. Next to every active key the list says where its calls came from in the last 30 days, for example &ldquo;Called from 203.0.113.4 and 198.51.100.7 in the last 30 days.&rdquo; When a key without an allow list was used at least 20 times over at least 7 days from no more than 5 addresses, <em>Only allow these addresses</em> limits it to exactly those, so a leaked key is refused anywhere else. A key called from more addresses (usually shared CI runners) gets no suggestion. Saving a list that would shut out an address that used the key in the last 7 days asks you to confirm and names that address; if V19 can&apos;t read the call records it asks the same way. <em>Allow from any address</em> removes a list again; that change raises a security alert for owners and admins. Calls made before December 9, 2026 have no recorded address and are not counted.</p>
   <p>A key can be rotated once; after that, rotate its replacement. While both keys overlap they count toward the 20 active keys, and a workspace enrolled in Governance can only rotate with the old key stopping now. Each rotation is in the audit log with who did it and when the old key ends, sends the <code>api_key.rotated</code> webhook, and, because it makes a new key, raises a security alert for owners and admins.</p>
  </DocSection>
  <DocSection id="ci" kicker="05" title="Use a key in CI">
   <p>Two endpoints are built for pipelines. With <em>read pipeline runs</em>, <code>GET /api/v1/environments/{"{slug}"}/variables</code> returns an environment&apos;s resolved configuration and its fingerprint, so a deployment can load its settings and record which configuration it used. With <em>report deployment check results</em>, <code>POST /api/v1/checks/results</code> records the result of a deployment check for a commit; the workflow generated on the Checks page uses it when the repository has a <code>V19_API_KEY</code> secret.</p>
   <p>With <em>request governed deployments from CI</em>, a pipeline asks V19 to deploy and every gate still applies (freezes, change windows, branch policy, approvals, checks). A gate refusal returns its code, for example <code>deploy_approval_required</code>; retry with the same <code>Idempotency-Key</code> after people approve. From Bash, use the <code>vxl</code> CLI:</p>
   <pre className="overflow-x-auto rounded-lg border border-white/10 bg-black/30 p-3 text-xs"><code>{`export VXL_API_KEY="$V19_API_KEY"
vxl ask deploy --env production --target acme/web@main --summary "Release 2.4" --wait 900
vxl deploy --repo acme/web --env production --ref main --idempotency-key "$GITHUB_RUN_ID" --wait`}</code></pre>
   <p>In GitHub Actions, the <em>V19 governed deploy</em> action does the same in one step: it requests the deployment, waits while people approve it in V19, follows it to the result and fails the job unless it succeeded. Re-running the job returns the same deployment instead of starting a second one.</p>
   <pre className="overflow-x-auto rounded-lg border border-white/10 bg-black/30 p-3 text-xs"><code>{`- uses: visionxixlabs/v19-deploy-action@v1
  with:
    api-key: \${{ secrets.V19_API_KEY }}
    environment: production`}</code></pre>
   <p>On Windows runners, call the same API from PowerShell:</p>
   <pre className="overflow-x-auto rounded-lg border border-white/10 bg-black/30 p-3 text-xs"><code>{`$H = @{ Authorization = "Bearer $env:V19_API_KEY"; "Idempotency-Key" = "$env:GITHUB_RUN_ID" }
$Body = @{ repository = "acme/web"; environment = "production"; ref = "main" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "https://visionxixlabs.com/api/v1/deployments" -Headers $H -ContentType "application/json" -Body $Body`}</code></pre>
   <p>Store the key as a repository secret, give it only the permissions those calls need, and choose a short expiry. Each key can make up to 120 calls a minute (a 429 response carries <code>Retry-After</code>), and every workspace can make at least 100,000 API calls a month. Every SDK has matching methods.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
