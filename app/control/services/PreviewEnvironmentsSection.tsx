import Link from "next/link";
import { prisma } from "@/lib/db";
import { describePreviewOutcome } from "@/lib/releaseops/previewEnvironments";
import type { FeedTriggerOptions } from "./ImageFeedsSection";

const RESULT: Record<string, string> = {
  created: "Preview environments turned on. The next same-repository pull request gets its own environment.",
  deleted: "Preview environments turned off for that repository. Its open previews were closed.",
  exists: "That repository already has preview environments.",
  key_unusable: "Choose an API key that is not revoked or expired and has the deploy:request scope.",
  limit: "This workspace has the most preview rules allowed (30). Remove one first.",
  invalid: "Check the repository, the workflow file name (such as deploy-preview.yml), the label (up to 50 characters), the time to live (1 to 720 hours) and the open-preview limit (1 to 50).",
  not_found: "That rule no longer exists.",
  unavailable: "Preview environments could not be saved right now. Nothing was changed.",
};
const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";

export async function PreviewEnvironmentsSection({ organizationId, canManage, result, options }: { organizationId: string; canManage: boolean; result: string | null; options: FeedTriggerOptions | null }) {
  const [rules, previews] = await Promise.all([
    prisma.previewEnvironmentRule.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 30, select: { id: true, repositoryFullName: true, workflowFile: true, requiredLabel: true, ttlHours: true, maxActive: true } }).catch(() => null),
    prisma.previewEnvironment.findMany({ where: { organizationId }, orderBy: { updatedAt: "desc" }, take: 50, select: { id: true, ruleId: true, pullRequestNumber: true, headRef: true, status: true, lastOutcome: true, lastDeployedSha: true, expiresAt: true } }).catch(() => null),
  ]);
  const message = result ? RESULT[result] ?? null : null;
  return (
    <section id="preview-environments" aria-labelledby="preview-environments-heading" className="mt-8 rounded-xl border border-white/8 p-4">
      <h2 id="preview-environments-heading" className="text-base font-medium">Preview environments</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">Give each pull request its own short-lived dev environment.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>When a pull request opens or gets a push, V19 creates an environment for it, points it at your preview workflow and deploys the pull request&apos;s branch through an API key, as that key&apos;s owner, with every gate applying. Only pull requests from branches in the same repository deploy; a fork&apos;s pull request never does. When the pull request closes, or nothing is deployed for the time to live, the environment closes: it keeps its history and takes no new deployments. Your workflow tears down the running resources, for example with a job on <code>pull_request: closed</code>; the environment input names the preview.</p></details>
      {message && <p role="status" className="mt-2 text-sm text-zinc-300">{message}</p>}
      {rules === null ? <p role="status" className="cockpit-unread mt-3">Preview environments could not be read.</p> : rules.length === 0 ? <p className="cockpit-empty-line mt-3">No repositories have preview environments yet.</p> : (
        <ul className="mt-3 divide-y divide-white/[0.07] rounded-lg border border-white/8 text-sm">
          {rules.map((r) => {
            const mine = (previews ?? []).filter((p) => p.ruleId === r.id);
            return (
              <li key={r.id} className="px-3 py-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="font-mono text-xs text-zinc-100">{r.repositoryFullName}</span>
                    <span className="text-zinc-300"> · .github/workflows/{r.workflowFile}</span>
                    <span className="block text-xs text-zinc-400">{r.requiredLabel ? `Pull requests labeled "${r.requiredLabel}"` : "Every same-repository pull request"} · closes after {r.ttlHours} hours idle · up to {r.maxActive} open</span>
                  </div>
                  {canManage && <form method="post" action="/api/control/services/preview-environments"><input type="hidden" name="action" value="delete" /><input type="hidden" name="id" value={r.id} /><button type="submit" className="cockpit-btn cockpit-btn-sm">Turn off</button></form>}
                </div>
                {mine.length > 0 && (
                  <ul className="mt-2 space-y-1 text-xs text-zinc-400">
                    {mine.map((p) => <li key={p.id}><span className="text-zinc-200">#{p.pullRequestNumber}</span> <span className="font-mono">{p.headRef}</span> · {p.status === "open" ? "Open" : "Closed"} · {describePreviewOutcome(p.lastOutcome)}{p.lastDeployedSha ? ` · ${p.lastDeployedSha.slice(0, 7)}` : ""}{p.status === "open" ? ` · closes ${p.expiresAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} if idle` : ""}</li>)}
                  </ul>)}
              </li>);
          })}
        </ul>)}
      {canManage && options && (options.repos.length === 0
        ? <p className="mt-3 text-sm text-zinc-400">Connect a repository first.</p>
        : options.deployKeys.length === 0
        ? <p className="mt-3 text-sm text-zinc-400">Create an API key with the <code>deploy:request</code> scope on the <Link href="/control/api-keys" className="underline">API keys</Link> page first; previews deploy as that key&apos;s owner.</p>
        : (
        <form method="post" action="/api/control/services/preview-environments" className="mt-4 grid max-w-2xl gap-3 sm:grid-cols-2 lg:max-w-none lg:grid-cols-4">
          <input type="hidden" name="action" value="create" />
          <label className="text-xs text-zinc-400">Repository<select name="repository" required className={input}>{options.repos.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
          <label className="text-xs text-zinc-400">Preview workflow file<input name="workflowFile" required maxLength={120} placeholder="deploy-preview.yml" className={input} /></label>
          <label className="text-xs text-zinc-400">Only pull requests with label (optional)<input name="requiredLabel" maxLength={50} placeholder="preview" className={input} /></label>
          <label className="text-xs text-zinc-400">Close after hours with no deploy<input name="ttlHours" type="number" min={1} max={720} step={1} defaultValue={72} className={input} /></label>
          <label className="text-xs text-zinc-400">Most open previews<input name="maxActive" type="number" min={1} max={50} step={1} defaultValue={10} className={input} /></label>
          <label className="text-xs text-zinc-400">Deploy as API key<select name="apiKeyId" required className={input}>{options.deployKeys.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
          <div className="flex items-end sm:col-span-2 lg:justify-end"><button type="submit" className="cockpit-btn cockpit-btn-primary">Turn on preview environments</button></div>
        </form>))}
    </section>
  );
}
