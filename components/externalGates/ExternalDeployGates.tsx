/**
 * Cockpit section: deployments in other CI/CD systems that wait on a V19
 * decision (Azure DevOps environment checks, GitLab protected environments), with setup.
 */
import { StatusDot } from "@/components/cockpit/StatusDot";
import type { StatusTone } from "@/lib/cockpit/statusTone";
import { GitlabGateConnect } from "./GitlabGateConnect";

const PROVIDER: Record<string, string> = { azure_devops: "Azure DevOps", gitlab: "GitLab" };
const where = (g: ExternalGateRow) => PROVIDER[g.provider] ?? g.provider;

export interface ExternalGateRow { id: string; provider: string; label: string; state: string; result: string | null; gatewayRequestId: string; lastError: string | null; createdAt: Date; reportedAt: Date | null }

const STATE: Record<string, { tone: StatusTone; text: (g: ExternalGateRow) => string }> = {
  waiting: { tone: "attention", text: (g) => g.lastError ? `Waiting · last report failed (${g.lastError}), retrying` : "Waiting on a decision below" },
  reported: { tone: "success", text: (g) => (g.provider === "gitlab" ? (g.result === "succeeded" ? "Approved in GitLab" : "Rejected in GitLab") : g.result === "succeeded" ? "Check passed in Azure DevOps" : "Check failed in Azure DevOps") },
  gave_up: { tone: "failed", text: (g) => g.lastError?.endsWith("_in_gitlab") ? `Ended in GitLab before a decision (${g.lastError.replace(/^deployment_|_in_gitlab$/g, "")})` : `Stopped reporting to ${where(g)} (${g.lastError ?? "unknown"})` },
};

export function ExternalDeployGates({ gates, endpoint, gitlabEndpoint, gitlabConnections }: { gates: ExternalGateRow[] | null; endpoint: string; gitlabEndpoint: string; gitlabConnections: Array<{ id: string; baseUrl: string; accountName: string }> | null }) {
  return (
    <section aria-labelledby="external-gates-heading" className="mt-6 rounded-xl border border-white/8 bg-white/2 p-4">
      <h2 id="external-gates-heading" className="text-base font-medium text-zinc-100">Deployments in Azure DevOps and GitLab</h2>
      <p className="mt-1 text-sm leading-6 text-zinc-400">Azure DevOps and GitLab environments can wait on V19 before a deployment job starts. Each deployment becomes a request below, decided by the same rules as everything else: the environment&apos;s approver group and approval level, two people where required, separation of duties and freezes. V19 then lets the deployment go ahead or stops it there.</p>
      <details className="mt-3 text-sm text-zinc-300">
        <summary className="cursor-pointer text-zinc-200">Set up Azure DevOps (about 5 minutes)</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-zinc-400">
          <li>Create a V19 API key with the governance:request permission (Settings → API keys). The person who creates it can&apos;t approve its deployments.</li>
          <li>In Azure DevOps, Project settings → Service connections → New → Generic. Server URL <code className="break-all font-mono text-xs text-zinc-300">{endpoint}</code>, any username, the V19 key as the password.</li>
          <li>Pipelines → Environments → your environment → Approvals and checks → Invoke REST API. Pick that connection, method POST, completion event <span className="text-zinc-300">Callback</span>, time between evaluations 0.</li>
          <li>Keep the default headers (they carry the plan and job token V19 needs). Body: <code className="font-mono text-xs text-zinc-300">{'{"environment": "prod-eu", "pipeline": "$(Build.DefinitionName)"}'}</code>, naming the V19 environment whose rules apply.</li>
          <li>Set the check timeout to how long a deployment may wait for people (V19 requests expire after 24 hours).</li>
        </ol>
      </details>
      <details className="mt-2 text-sm text-zinc-300">
        <summary className="cursor-pointer text-zinc-200">Set up GitLab (about 5 minutes, Premium or Ultimate)</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-zinc-400">
          <li>Create a GitLab user for V19 (for example v19-approver), add it to the project as Developer or higher, and create a personal access token for it with the api scope.</li>
          <li>Connect it below. V19 checks the token with GitLab and stores it encrypted.</li>
          <li>In GitLab, Settings → CI/CD → Protected environments: protect the environment and require 1 approval from that user.</li>
          <li>Settings → Webhooks: URL <code className="break-all font-mono text-xs text-zinc-300">{gitlabEndpoint}</code>, a V19 API key with governance:request as the Secret token, and Deployment events.</li>
          <li>If the V19 environment has another name, add <code className="font-mono text-xs text-zinc-300">?environment=prod-eu</code> to the URL. V19 reads the deployment back from GitLab before asking anyone.</li>
        </ol>
        {gitlabConnections === null ? <p role="status" className="mt-2 text-xs text-zinc-400">GitLab connections could not be read right now.</p> : <GitlabGateConnect connections={gitlabConnections} />}
      </details>
      {gates === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Waiting deployments could not be read right now.</p>
        : gates.length === 0 ? <p className="mt-3 text-sm text-zinc-400">No Azure DevOps or GitLab deployment has asked V19 yet.</p>
        : <ul aria-label="Deployments waiting on V19" className="mt-3 space-y-2 text-sm">{gates.map((g) => {
          const s = STATE[g.state] ?? STATE.waiting;
          return (
            <li key={g.id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-white/8 p-3">
              <span className="min-w-0 break-words text-zinc-200 [overflow-wrap:anywhere]"><span className="text-zinc-400">{where(g)} · </span>{g.label}</span>
              <StatusDot tone={s.tone} label={s.text(g)} />
            </li>);
        })}</ul>}
    </section>
  );
}
