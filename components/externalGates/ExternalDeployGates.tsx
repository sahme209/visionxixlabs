/**
 * Cockpit section: deployments in other CI/CD systems that wait on a V19
 * decision (Azure DevOps checks, GitLab protected environments, Harness Approval steps,
 * Octopus manual interventions, and Kubernetes rollouts asking from the cluster), with setup.
 */
import { StatusDot } from "@/components/cockpit/StatusDot";
import type { StatusTone } from "@/lib/cockpit/statusTone";
import { ApproverConnect } from "./ApproverConnect";

const PROVIDER: Record<string, string> = { azure_devops: "Azure DevOps", gitlab: "GitLab", harness: "Harness", octopus: "Octopus Deploy", kubernetes: "Kubernetes" };
const where = (g: ExternalGateRow) => PROVIDER[g.provider] ?? g.provider;

export interface ExternalGateRow { id: string; provider: string; label: string; state: string; result: string | null; gatewayRequestId: string; lastError: string | null; createdAt: Date; reportedAt: Date | null }

const STATE: Record<string, { tone: StatusTone; text: (g: ExternalGateRow) => string }> = {
  waiting: { tone: "attention", text: (g) => g.lastError ? `Waiting · last report failed (${g.lastError}), retrying` : "Waiting on a decision below" },
  reported: { tone: "success", text: (g) => g.lastError === "kubernetes_review_stop" ? "Refused by the Kubernetes change review" : g.provider === "kubernetes" ? (g.result === "succeeded" ? "Approved; the cluster went ahead on its next question" : "Not approved; the cluster stops on its next question") : (g.provider === "azure_devops" ? (g.result === "succeeded" ? "Check passed in Azure DevOps" : "Check failed in Azure DevOps") : `${g.result === "succeeded" ? "Approved" : "Rejected"} in ${where(g)}`) },
  gave_up: { tone: "failed", text: (g) => g.lastError?.endsWith("_in_gitlab") ? `Ended in GitLab before a decision (${g.lastError.replace(/^deployment_|_in_gitlab$/g, "")})` : `Stopped reporting to ${where(g)} (${g.lastError ?? "unknown"})` },
};

type Conn = { id: string; provider: string; baseUrl: string; accountName: string };

export function ExternalDeployGates({ gates, endpoint, gitlabEndpoint, connections, appUrl }: { gates: ExternalGateRow[] | null; endpoint: string; gitlabEndpoint: string; connections: Conn[] | null; appUrl: string }) {
  const of = (p: string) => (connections ?? []).filter((c) => c.provider === p);
  return (
    <section aria-labelledby="external-gates-heading" className="mt-6 rounded-xl border border-white/8 bg-white/2 p-4">
      <h2 id="external-gates-heading" className="text-base font-medium text-zinc-100">Deployments in other CI/CD tools</h2>
      <p className="mt-1 text-sm leading-6 text-zinc-400">Azure DevOps, GitLab, Harness and Octopus Deploy deployments can wait on V19 before a deployment job starts. Each deployment becomes a request below, decided by the same rules as everything else: the environment&apos;s approver group and approval level, two people where required, separation of duties and freezes. V19 then lets the deployment go ahead or stops it there.</p>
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
        {connections === null ? <p role="status" className="mt-2 text-xs text-zinc-400">Connections could not be read right now.</p> : <ApproverConnect provider="gitlab" connections={of("gitlab")} />}
      </details>
      <details className="mt-2 text-sm text-zinc-300">
        <summary className="cursor-pointer text-zinc-200">Set up Harness (about 10 minutes)</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-zinc-400">
          <li>In Harness, create a service account for V19 that can approve pipelines in the project, give it an API key, and connect it below with your account ID.</li>
          <li>In the deploy stage, add a Harness Approval step whose approvers are only that service account (minimum count 1).</li>
          <li>Before it, add an HTTP step: POST <code className="break-all font-mono text-xs text-zinc-300">{appUrl}/api/v1/gates/harness</code>, header <code className="font-mono text-xs text-zinc-300">Authorization: Bearer</code> with a V19 key (governance:request) from a Harness secret, body <code className="break-all font-mono text-xs text-zinc-300">{'{"executionId":"<+pipeline.executionId>","orgIdentifier":"<+org.identifier>","projectIdentifier":"<+project.identifier>","environment":"prod-eu","service":"<+service.name>"}'}</code>.</li>
          <li>If the stage has several Approval steps, give the V19 one a callback ID and send it as callbackId.</li>
        </ol>
        {connections === null ? null : <ApproverConnect provider="harness" connections={of("harness")} />}
      </details>
      <details className="mt-2 text-sm text-zinc-300">
        <summary className="cursor-pointer text-zinc-200">Set up Octopus Deploy (about 10 minutes)</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-zinc-400">
          <li>In Octopus, create a service account for V19, put it in a team scoped to the project and environment, give it an API key, and connect it below.</li>
          <li>Add a Manual Intervention Required step whose responsible team is that team only.</li>
          <li>Before it, add a Run a Script step that posts to <code className="break-all font-mono text-xs text-zinc-300">{appUrl}/api/v1/gates/octopus</code> with a V19 key (governance:request) from a sensitive variable and the body <code className="break-all font-mono text-xs text-zinc-300">{'{"taskId":"#{Octopus.Task.Id}","spaceId":"#{Octopus.Space.Id}","project":"#{Octopus.Project.Name}","release":"#{Octopus.Release.Number}","environment":"#{Octopus.Environment.Name}"}'}</code>.</li>
        </ol>
        {connections === null ? null : <ApproverConnect provider="octopus" connections={of("octopus")} />}
      </details>
      <details className="mt-2 text-sm text-zinc-300">
        <summary className="cursor-pointer text-zinc-200">Set up Kubernetes: Argo CD, Argo Rollouts or Flagger (about 10 minutes)</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-zinc-400">
          <li>Create a V19 key with governance:request and store it in the cluster: <code className="break-all font-mono text-xs text-zinc-300">kubectl create secret generic v19-gate --from-literal=key=&lt;key&gt;</code> in the app&apos;s namespace.</li>
          <li>Argo CD: add the V19 gate Job to the app&apos;s manifests as a PreSync hook. Argo Rollouts: use the same Job as a <code className="font-mono text-xs text-zinc-300">job</code> metric in prePromotionAnalysis. The Job posts to <code className="break-all font-mono text-xs text-zinc-300">{appUrl}/api/v1/gates/kubernetes</code> and waits; it exits 0 when V19 approves and 1 when it refuses. Copy the Job from <a className="underline" href="/docs/agent-gateway#kubernetes">the guide</a>.</li>
          <li>Flagger: add a confirm-rollout webhook to <code className="break-all font-mono text-xs text-zinc-300">{appUrl}/api/v1/gates/flagger</code> with cluster, environment, commit and repository in its metadata. The canary moves on only once V19 approves.</li>
          <li>With a repository and commit, V19 reads what the change does to the cluster first; a stop finding refuses the rollout before anyone is asked.</li>
        </ol>
      </details>
      {gates === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Waiting deployments could not be read right now.</p>
        : gates.length === 0 ? <p className="mt-3 text-sm text-zinc-400">No deployment from another CI/CD tool has asked V19 yet.</p>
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
