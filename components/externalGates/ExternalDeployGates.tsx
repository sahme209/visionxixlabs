/**
 * Cockpit section: deployments in other CI/CD systems that wait on a V19
 * decision (Azure DevOps environment checks today), with setup steps.
 */
import { StatusDot } from "@/components/cockpit/StatusDot";
import type { StatusTone } from "@/lib/cockpit/statusTone";

export interface ExternalGateRow { id: string; provider: string; label: string; state: string; result: string | null; gatewayRequestId: string; lastError: string | null; createdAt: Date; reportedAt: Date | null }

const STATE: Record<string, { tone: StatusTone; text: (g: ExternalGateRow) => string }> = {
  waiting: { tone: "attention", text: (g) => g.lastError ? `Waiting · last report failed (${g.lastError}), retrying` : "Waiting on a decision below" },
  reported: { tone: "success", text: (g) => (g.result === "succeeded" ? "Check passed in Azure DevOps" : "Check failed in Azure DevOps") },
  gave_up: { tone: "failed", text: (g) => `Stopped reporting (${g.lastError ?? "unknown"}); Azure DevOps fails the check on its timeout` },
};

export function ExternalDeployGates({ gates, endpoint }: { gates: ExternalGateRow[] | null; endpoint: string }) {
  return (
    <section aria-labelledby="external-gates-heading" className="mt-6 rounded-xl border border-white/8 bg-white/2 p-4">
      <h2 id="external-gates-heading" className="text-base font-medium text-zinc-100">Deployments in Azure DevOps</h2>
      <p className="mt-1 text-sm leading-6 text-zinc-400">An Azure DevOps environment can wait on V19 before any deployment job starts. Each deployment becomes a request below, decided by the same rules as everything else: the environment&apos;s approver group and approval level, two people where required, separation of duties and freezes. V19 then passes or fails the check in Azure DevOps.</p>
      <details className="mt-3 text-sm text-zinc-300">
        <summary className="cursor-pointer text-zinc-200">Set it up (about 5 minutes)</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-zinc-400">
          <li>Create a V19 API key with the governance:request permission (Settings → API keys). The person who creates it can&apos;t approve its deployments.</li>
          <li>In Azure DevOps, Project settings → Service connections → New → Generic. Server URL <code className="break-all font-mono text-xs text-zinc-300">{endpoint}</code>, any username, the V19 key as the password.</li>
          <li>Pipelines → Environments → your environment → Approvals and checks → Invoke REST API. Pick that connection, method POST, completion event <span className="text-zinc-300">Callback</span>, time between evaluations 0.</li>
          <li>Keep the default headers (they carry the plan and job token V19 needs). Body: <code className="font-mono text-xs text-zinc-300">{'{"environment": "prod-eu", "pipeline": "$(Build.DefinitionName)"}'}</code>, naming the V19 environment whose rules apply.</li>
          <li>Set the check timeout to how long a deployment may wait for people (V19 requests expire after 24 hours).</li>
        </ol>
      </details>
      {gates === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Waiting deployments could not be read right now.</p>
        : gates.length === 0 ? <p className="mt-3 text-sm text-zinc-400">No Azure DevOps deployment has asked V19 yet.</p>
        : <ul aria-label="Azure DevOps deployments" className="mt-3 space-y-2 text-sm">{gates.map((g) => {
          const s = STATE[g.state] ?? STATE.waiting;
          return (
            <li key={g.id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-white/8 p-3">
              <span className="min-w-0 break-words text-zinc-200 [overflow-wrap:anywhere]">{g.label}</span>
              <StatusDot tone={s.tone} label={s.text(g)} />
            </li>);
        })}</ul>}
    </section>
  );
}
