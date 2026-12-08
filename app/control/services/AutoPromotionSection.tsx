import Link from "next/link";
import { prisma } from "@/lib/db";
import { describePromotionOutcome } from "@/lib/releaseops/autoPromotion";
import type { FeedTriggerOptions } from "./ImageFeedsSection";

const RESULT: Record<string, string> = {
  created: "Automatic promotion saved. The next success in the first environment is promoted through the second environment's gates.",
  deleted: "Automatic promotion removed.",
  exists: "That repository already promotes between those environments.",
  key_unusable: "Choose an API key that is not revoked or expired and has the deploy:request scope.",
  limit: "This workspace has the most automatic promotions allowed (30). Remove one first.",
  invalid: "Check the repository, both environments (they must differ) and the soak time (0 to 1440 minutes).",
  not_found: "That rule no longer exists.",
  unavailable: "Automatic promotions could not be saved right now. Nothing was changed.",
};
const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";

export async function AutoPromotionSection({ organizationId, canManage, result, options }: { organizationId: string; canManage: boolean; result: string | null; options: FeedTriggerOptions | null }) {
  const rules = await prisma.autoPromotionRule.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 30, select: { id: true, repositoryFullName: true, fromEnvironmentId: true, toEnvironmentId: true, soakMinutes: true, lastCheckedAt: true, lastOutcome: true, lastCommitSha: true } }).catch(() => null);
  const envName = new Map((options?.environments ?? []).map((e) => [e.id, e.name]));
  const message = result ? RESULT[result] ?? null : null;
  return (
    <section id="auto-promotion" aria-labelledby="auto-promotion-heading" className="mt-8 rounded-xl border border-white/8 p-4">
      <h2 id="auto-promotion-heading" className="text-base font-medium">Automatic promotion</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">When a repository&apos;s deployment to one environment succeeds, deploy the same commit to the next, optionally after a soak time.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>V19 checks every 10 minutes and promotes only the latest success, as a promotion: the ref must still point at the exact commit (and image digest) that succeeded, and the next environment&apos;s own change window, freeze, checks, rings and approvals all apply. A promotion waiting for approval, a change window or a freeze is tried again for 24 hours. It deploys through an API key, as that key&apos;s owner; revoke the key to stop it. Only image and workflow deployments can be promoted.</p></details>
      {message && <p role="status" className="mt-2 text-sm text-zinc-300">{message}</p>}
      {rules === null ? <p role="status" className="cockpit-unread mt-3">Automatic promotions could not be read.</p> : rules.length === 0 ? <p className="cockpit-empty-line mt-3">No automatic promotions yet.</p> : (
        <ul className="mt-3 divide-y divide-white/[0.07] rounded-lg border border-white/8 text-sm">
          {rules.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
              <div>
                <span className="font-mono text-xs text-zinc-100">{r.repositoryFullName}</span>
                <span className="text-zinc-300"> {envName.get(r.fromEnvironmentId) ?? "Removed environment"} → {envName.get(r.toEnvironmentId) ?? "Removed environment"}</span>
                <span className="block text-xs text-zinc-400">{r.soakMinutes > 0 ? `After ${r.soakMinutes} minutes of soak` : "Right after success"}</span>
                <span className="block text-xs text-zinc-400">Last: {describePromotionOutcome(r.lastOutcome)}{r.lastCommitSha ? ` · ${r.lastCommitSha.slice(0, 7)}` : ""}{r.lastCheckedAt ? ` · ${r.lastCheckedAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : ""}</span>
              </div>
              {canManage && <form method="post" action="/api/control/services/auto-promotions"><input type="hidden" name="action" value="delete" /><input type="hidden" name="id" value={r.id} /><button type="submit" className="cockpit-btn cockpit-btn-sm">Remove</button></form>}
            </li>))}
        </ul>)}
      {canManage && options && (options.repos.length === 0 || options.environments.length < 2
        ? <p className="mt-3 text-sm text-zinc-400">Connect a repository and add at least two environments in the desktop app first.</p>
        : options.deployKeys.length === 0
        ? <p className="mt-3 text-sm text-zinc-400">Create an API key with the <code>deploy:request</code> scope on the <Link href="/control/api-keys" className="underline">API keys</Link> page first; promotions deploy as that key&apos;s owner.</p>
        : (
        <form method="post" action="/api/control/services/auto-promotions" className="mt-4 grid max-w-2xl gap-3 sm:grid-cols-2 lg:max-w-none lg:grid-cols-6">
          <input type="hidden" name="action" value="create" />
          <label className="text-xs text-zinc-400">Repository<select name="repository" required className={input}>{options.repos.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
          <label className="text-xs text-zinc-400">Soak time in minutes<input name="soakMinutes" type="number" min={0} max={1440} step={1} defaultValue={0} className={input} /></label>
          <label className="text-xs text-zinc-400">When it succeeds in<select name="fromEnvironmentId" required className={input}>{options.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
          <label className="text-xs text-zinc-400">Promote to<select name="toEnvironmentId" required defaultValue={options.environments[1]?.id} className={input}>{options.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
          <label className="text-xs text-zinc-400">Deploy as API key<select name="apiKeyId" required className={input}>{options.deployKeys.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
          <div className="flex items-end sm:col-span-2 lg:col-span-1 lg:justify-end"><button type="submit" className="cockpit-btn cockpit-btn-primary">Add automatic promotion</button></div>
        </form>))}
    </section>
  );
}
