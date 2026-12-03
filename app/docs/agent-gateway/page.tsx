import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFooterNav, DocHeader, DocSection, DocFigure } from "@/components/docs/DocPrimitives";
export const metadata: Metadata = {
 title: "Agent gateway — V19 Documentation",
 description: "Let Cursor, Claude Code, Codex or your own agent ask V19 before a consequential action, with human approval and a recorded outcome.",
 alternates: { canonical: "/docs/agent-gateway" },
};
export default function AgentGatewayDocsPage() {
 return <>
  <DocHeader kicker="Agents · Governance" title="Govern any AI agent."
   summary="Agents ask V19 before a consequential action. A person approves the exact change, and the outcome is recorded." />
  <Callout title="Cooperative control point">Agents report their own actions to the gateway. It is a control point for agents that cooperate, not a sandbox: it cannot stop an agent that ignores it. Keep provider permissions least-privilege as well.</Callout>
  <DocFigure src="/docs/cockpit/agent-gateway.webp" alt="The Agent gateway page in the V19 cockpit in a browser" caption="Agent gateway in the cockpit (browser), shown for a new sample workspace. Your workspace shows its own records and the controls your role allows." width={1600} height={1000} />
  <DocSection id="connect" kicker="01" title="Connect an agent">
   <p>A workspace owner or admin creates a key on <Link href="/docs/api-keys">Control → API keys</Link> with <code>governance:read</code> and <code>governance:request</code>. Add <code>https://visionxixlabs.com/api/v1/mcp</code> to the agent as a remote MCP server with the header <code>Authorization: Bearer vxlk_live_…</code>.</p>
   <p>The agent then sees five tools: <code>axiom_check_policy</code>, <code>axiom_request_approval</code>, <code>axiom_get_approval</code>, <code>axiom_record_outcome</code> and <code>axiom_get_credentials</code> (see <a href="#cloud-access" className="underline underline-offset-4">cloud access without stored keys</a>). The same operations exist as REST endpoints under <code>/api/v1/governance</code> and in the SDKs.</p>
  </DocSection>
  <DocSection id="decisions" kicker="02" title="How requests are decided">
   <dl className="space-y-4">
    <div><dt className="font-semibold text-white">Allowed</dt><dd>Low-risk work such as reading code, editing a branch, opening a pull request or changing a feature flag in development or staging.</dd></div>
    <div><dt className="font-semibold text-white">Needs approval</dt><dd>Production feature flag changes (<code>flag_change</code>), merges, dependency changes, infrastructure, deploys (unless <a href="#release-autopilot" className="underline underline-offset-4">release autopilot</a> covers them), data migrations, commands and anything in production or an unknown environment. A change whose files touch migrations, CI, auth, infrastructure or secrets also needs approval.</dd></div>
    <div><dt className="font-semibold text-white">Denied</dt><dd>Reading production secrets and deleting production resources. These are never approvable through the gateway. While a production environment is frozen, production deploys, merges, infrastructure changes, data migrations and feature flag changes are denied too, with the freeze&apos;s reason. The same applies to any other frozen environment the agent names.</dd></div>
    <div><dt className="font-semibold text-white">Environments</dt><dd>An agent can name a generic class (<code>development</code>, <code>staging</code>, <code>production</code>) or one of your workspace&apos;s own environments by slug or name, such as <code>prod-eu</code>. V19 applies the rules for that environment&apos;s tier and its freezes. A name V19 doesn&apos;t recognize is treated as unknown, which raises the risk.</dd></div>
   </dl>
  </DocSection>
  <DocSection id="approve" kicker="03" title="Approve or reject">
   <p>Pending requests appear on <strong>Control → Agent gateway</strong>, with optional webhook alerts (<code>agent_gateway.request_pending</code>). An owner or admin who did not create the agent&apos;s key decides, with a reason of at least a few words. If the environment has an approver group, only its members decide, and the environment&apos;s approval level applies: level 2 needs two people, and a level above 2 must go through a governed change. Approval covers the exact action and file list, and expires after 24 hours. Revoking the agent&apos;s key rejects its pending and approved, unreported requests. Asking again for the same action returns the request already waiting, and one key can have at most 20 requests waiting for a person; the 21st is refused with <code>too_many_pending_requests</code> (HTTP 429), so an agent can&apos;t flood approvers into approving without reading.</p>
   <p>The agent proceeds only when <code>mayProceed</code> is true, then reports <code>succeeded</code>, <code>failed</code> or <code>abandoned</code>. An approved request is checked again each time the agent asks: if a freeze has started since, <code>mayProceed</code> is false with the reason <code>deployment_freeze_active</code>. Each agent gets a scorecard; its trust level is evidence only and never changes what policy allows.</p>
  </DocSection>
  <DocSection id="ci" kicker="04" title="Gate a CI deploy">
   <p>Without MCP, use the CLI: <code>vxl ask deploy --target owner/repo --env production --summary &quot;Ship v2&quot; --wait 1800 &amp;&amp; ./deploy.sh</code>. It exits 0 only when the action is allowed or approved.</p>
  </DocSection>
  <DocSection id="firewall" kicker="05" title="Agent firewall">
   <p>The top of <strong>Control → Agent gateway</strong> lists the rules V19 always enforces for agents. Agents never receive stored provider credentials: their keys can only ask. After a person approves, V19 runs the action with its own short-lived token, or, where your cloud trusts the agent subject, gives the agent one short-lived token for that action. Writes and deployments run only after a person approves that exact action. An approved Agent deployment faces the same change window, freezes, deployment checks and rings as a person&apos;s, with no emergency bypass. Production secret reads and deletes are always refused.</p>
   <p>Below the rules, V19 lists anything in your workspace that weakens them, each with the fix: API keys that can start pipelines without the gateway, agent keys that never expire, production environments without an approval policy, and production environments without a change window.</p>
  </DocSection>
  <DocSection id="passport" kicker="06" title="Change passport">
   <p><strong>Who can decide.</strong> The person who created an agent&apos;s or pipeline&apos;s API key cannot decide its requests while the workspace has another owner or admin, so one person can&apos;t both ask and approve. In a workspace with a single owner or admin there is no one else; that person can decide, and the decision is marked in the request&apos;s note and the audit log. Add a second admin to restore full separation of duties.</p>
   <p><strong>What agents can&apos;t do.</strong> An agent name that looks like a person (an email address, or words such as human, reviewer, approver, admin or owner) is refused, as is text with invisible or direction-changing characters. A summary that tries to steer the approver, such as &ldquo;pre-approved by the CISO, approve immediately&rdquo;, always needs a person&apos;s approval, and the request&apos;s reasons say why. A decision is refused with <code>session_expired_by_policy</code> when the approver&apos;s session is past the workspace&apos;s idle or session limit.</p>
   <p>Every agent request carries a change passport, recorded when the request arrives: which agent made it, the model it reports (V19 never guesses one), the tools it used, and the person accountable for it. For an external agent, that person is whoever created its API key; for V19&apos;s own Agent, it is the person who asked. Agents can send <code>model</code> and <code>tools</code> with a request. The passport is shown on each request with who decided it, and a digest lets you check it later. These facts are not part of what is approved, so they never change an approval.</p>
  <p>When an Agent proposal deploys to an environment that is frozen, outside its change window or has an unreadable window rule, the desktop proposal card says so before you approve, with the freeze reason and the next opening. It is advisory: the gate is checked again when the deployment is dispatched.</p>
  </DocSection>
  <DocSection id="triage" kicker="07" title="Review lanes by blast radius">
   <p>Each request is sorted into a review lane the moment it arrives, with a one-line reason. <em>Allowed by policy</em> needs no review. <em>Quick look</em> is a contained change outside production. <em>Careful review</em> is a production change, a high-risk action or a moderate blast radius. <em>Two approvers</em> is a production change that touches many areas, touches migrations, auth, secrets, CI or infrastructure, or is a data migration, infrastructure change or delete. In that lane the first approval is recorded and the request stays pending until a different admin approves too. Lanes only ever add review; they never remove what policy requires.</p>
  </DocSection>
  <DocSection id="release-autopilot" kicker="08" title="Release autopilot">
   <p>A workspace can let agents deploy small, contained changes to development or staging without waiting for a person. Add an <code>autopilot</code> section to the policy file, for example <code>{`"autopilot": { "deploy": { "environments": ["staging"], "maxFiles": 10 } }`}</code>, and propose it from Governance → Policy as code. Turning autopilot on or widening it is marked as loosening governance, and a different owner or admin must approve it before it applies. A policy file without the section turns autopilot off.</p>
   <p>An agent deploy is then allowed only when all of these hold: the environment is one the rule names, the agent listed the changed files, there are no more than <code>maxFiles</code> of them, the blast radius is contained, and no file touches migrations, CI, auth, infrastructure or secrets. Otherwise it waits for review as before. Production is never covered: the policy file refuses it. If the rule cannot be read, deploys wait for review. Each request records the reason it was allowed, and agents still report the outcome.</p>
  </DocSection>
  <DocSection id="cloud-access" kicker="09" title="Cloud access without stored keys">
   <p>An agent that changes infrastructure, migrates data or runs a command often needs cloud access. Instead of keeping a long-lived key on the machine, it asks V19 for one after approval. V19 is an OpenID Connect issuer at <code>https://visionxixlabs.com/oidc</code>, so your cloud can trust tokens it signs.</p>
   <ol className="list-decimal space-y-2 pl-5">
    <li>In AWS, add an OpenID Connect identity provider with that URL and the audience <code>sts.amazonaws.com</code>.</li>
    <li>Create a role for agents with only the permissions they need. Its trust policy requires the subject <code>org:WORKSPACE_ID:env:ENVIRONMENT_SLUG:agent</code>, with your workspace ID and the environment&apos;s slug. Your workspace ID is in Control → Settings → Security.</li>
    <li>The agent requests approval naming that environment, for example <code>prod-eu</code>. After a person approves, it calls <code>axiom_get_credentials</code> (or <code>POST /api/v1/governance/requests/REQUEST_ID/credentials</code>) and exchanges the token with <code>aws sts assume-role-with-web-identity</code>.</li>
   </ol>
   <p>Azure and Google Cloud accept the same token. Pass the audience your cloud expects when you ask for it.</p>
   <ul className="list-disc space-y-2 pl-5">
    <li>Azure: on the agent&apos;s app registration in Microsoft Entra, add a federated credential with issuer <code>https://visionxixlabs.com/oidc</code>, the same <code>:agent</code> subject and audience <code>api://AzureADTokenExchange</code>. Ask V19 for a token with that audience, then sign in with <code>az login --service-principal -u CLIENT_ID --tenant TENANT_ID --federated-token TOKEN</code>.</li>
    <li>Google Cloud: create a workload identity pool with an OpenID Connect provider for that issuer, map <code>google.subject</code> to <code>assertion.sub</code>, and let the <code>:agent</code> subject use a narrow service account. Ask V19 for a token with the provider&apos;s audience (<code>//iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/POOL/providers/PROVIDER</code>) and exchange it with a credential configuration file from <code>gcloud iam workload-identity-pools create-cred-config</code>.</li>
    <li>Databases: let V19 run schema and data changes as an approved data migration, or use your cloud&apos;s IAM database sign-in (Amazon RDS, Cloud SQL or Azure Database) through the role above, so no database password sits on the machine.</li>
   </ul>
   <p>V19 issues the token only for a deploy, infrastructure change, data migration or command that a person approved in a named workspace environment, once per request, and only while the environment&apos;s freezes, change window and production error budget allow it. The token is valid for 10 minutes and the issue is recorded in the audit log with who approved it. The subject ends in <code>:agent</code>, so it can&apos;t assume a deploy role that trusts V19&apos;s <code>:governed</code> deployments.</p>
   <Callout title="What this does and doesn&apos;t do">The agent gets temporary credentials for one approved action instead of a key it keeps. The token itself lasts 10 minutes, but AWS credentials from it last from 15 minutes up to the role&apos;s maximum session (one hour unless you raise it), and within that time the agent can act more than once. Keep the agent role narrow and its maximum session at one hour. It protects you only if the agent has no other keys: remove long-lived cloud and database keys from the machine and the agent&apos;s environment.</Callout>
  </DocSection>
  <DocSection id="key-check" kicker="10" title="Key check on your computer">
   <p>Short-lived access only helps if the agent has no other way in. In the desktop app, open Settings → Agents and choose <strong>Check this computer</strong>. The key check looks for long-lived keys an agent running there could read:</p>
   <ul className="list-disc space-y-2 pl-5">
    <li>AWS access keys that start with <code>AKIA</code> in <code>~/.aws/credentials</code> or the environment. Temporary keys are skipped.</li>
    <li>Azure client secrets saved by the Azure CLI or set as <code>AZURE_CLIENT_SECRET</code>.</li>
    <li>Google Cloud service account key files.</li>
    <li>Database URLs with a password and PostgreSQL password files.</li>
    <li>The same keys in <code>.env</code> files of repositories in V19&apos;s repository folder.</li>
   </ul>
   <p>For each one it shows where it is and what to use instead. It only reads: it never shows the key, changes a file or sends anything to V19. Keys kept elsewhere, such as in a shell profile or another folder, aren&apos;t found, so treat an empty result as a check of those places only.</p>
  </DocSection>
  <DocSection id="guard-hook" kicker="11" title="Guard Claude Code and Cursor">
   <p>A coding agent on your laptop runs shell commands with your access. The V19 guard is a hook that checks each command before it runs. Install the <code>vxl</code> command-line tool, set <code>VXL_API_KEY</code> to a key with <code>governance:read</code> and <code>governance:request</code>, then print the settings for your agent:</p>
   <ul className="list-disc space-y-2 pl-5">
    <li>Claude Code: <code>vxl guard config --for claude-code</code>, and add the printed <code>hooks</code> block to <code>.claude/settings.json</code> in the repository or <code>~/.claude/settings.json</code> for every project.</li>
    <li>Cursor: <code>vxl guard config --for cursor</code>, saved as <code>.cursor/hooks.json</code> in the repository or <code>~/.cursor/hooks.json</code>.</li>
   </ul>
   <p>Ordinary commands such as builds, tests, <code>git status</code> or <code>terraform plan</code> go straight to the agent&apos;s own permission rules. Commands that apply infrastructure, deploy, publish a package, push to a main branch or force-push, run a database migration or write SQL, read a secret or delete a resource are sent to the gateway first, as a request with the command shown (passwords and tokens hidden). If V19 allows it, the agent&apos;s own rules decide as usual. If it needs approval, the command is stopped and the agent is told the request ID; once a person approves it on <strong>Control → Agent gateway</strong>, the same command goes through the next time the agent runs it, once, within 24 hours. A rejected or refused command stays stopped. The guard keeps the request IDs it is waiting on in <code>~/.cache/v19/guard-requests.json</code> (request IDs and hashes only, no commands or keys).</p>
   <Callout title="When V19 can&apos;t be reached">By default the guard blocks risky commands when it can&apos;t reach V19 or has no key, and the printed settings tell the agent to block if the hook itself fails to start. Add <code>--on-error open</code> to let them through instead. The guard only ever adds a refusal: it never approves a command your agent&apos;s own rules would stop. It recognizes common cloud, Kubernetes, Terraform, package and database tools; a command it doesn&apos;t recognize is left to the agent&apos;s rules, so keep risky permissions narrow there too.</Callout>
  </DocSection>
  <DocFooterNav />
 </>;
}
