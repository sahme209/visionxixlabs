import { prisma } from "@/lib/db";

const RESULT: Record<string, string> = {
  blocked: "Release blocked. V19 refuses every deployment of that commit, including emergency bypasses, rollbacks and automatic deploys.",
  unblocked: "Release unblocked. That commit can be deployed again through the usual gates.",
  limit: "This workspace has the most active blocks allowed (200). Unblock one first.",
  invalid: "Choose a connected repository, enter the full 40-character commit SHA and give a reason of 3 to 300 characters.",
  not_found: "That block no longer exists.",
  unavailable: "The block could not be saved right now. Nothing was changed.",
};
const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";

export async function BlockedReleasesSection({ organizationId, canManage, result, repos }: { organizationId: string; canManage: boolean; result: string | null; repos: string[] | null }) {
  const rows = await prisma.blockedRelease.findMany({ where: { organizationId }, orderBy: [{ unblockedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }], take: 50, select: { id: true, repositoryFullName: true, commitSha: true, reason: true, createdAt: true, unblockedAt: true } }).catch(() => null);
  const active = rows?.filter((r) => r.unblockedAt === null) ?? [];
  const lifted = rows?.filter((r) => r.unblockedAt !== null).slice(0, 10) ?? [];
  const message = result ? RESULT[result] ?? null : null;
  return (
    <section id="blocked-releases" aria-labelledby="blocked-releases-heading" className="mt-10 rounded-xl border border-white/8 p-4">
      <h2 id="blocked-releases-heading" className="text-base font-medium">Blocked releases</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">Stop a commit from being deployed anywhere, for example when a bug or vulnerability turns up in it after it reached staging. V19 refuses every deployment of a blocked commit: ordinary and automatic deploys, emergency bypasses and rollbacks. The block is recorded in the audit log, and unblocking keeps the record.</p>
      {message && <p role="status" className="mt-2 text-sm text-zinc-300">{message}</p>}
      {rows === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Blocked releases could not be read.</p> : active.length === 0 ? <p className="mt-3 text-sm text-zinc-400">No releases are blocked.</p> : (
        <ul className="mt-3 divide-y divide-white/[0.07] rounded-lg border border-white/8 text-sm">
          {active.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
              <div>
                <span className="font-mono text-xs text-zinc-100">{r.repositoryFullName}@{r.commitSha.slice(0, 12)}</span>
                <span className="block text-xs text-zinc-300">{r.reason}</span>
                <span className="block text-xs text-zinc-400">Blocked {r.createdAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
              </div>
              {canManage && <form method="post" action="/api/control/services/blocked-releases"><input type="hidden" name="action" value="unblock" /><input type="hidden" name="id" value={r.id} /><button type="submit" className="rounded-full border border-white/15 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5">Unblock</button></form>}
            </li>))}
        </ul>)}
      {lifted.length > 0 && <p className="mt-2 text-xs text-zinc-500">Recently unblocked: {lifted.map((r) => `${r.repositoryFullName}@${r.commitSha.slice(0, 7)}`).join(", ")}</p>}
      {canManage && repos && (repos.length === 0 ? <p className="mt-3 text-sm text-zinc-400">Connect a repository first.</p> : (
        <form method="post" action="/api/control/services/blocked-releases" className="mt-4 grid max-w-2xl gap-3 sm:grid-cols-2">
          <input type="hidden" name="action" value="block" />
          <label className="text-xs text-zinc-400">Repository<select name="repository" required className={input}>{repos.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
          <label className="text-xs text-zinc-400">Commit SHA (all 40 characters)<input name="commitSha" required minLength={40} maxLength={40} pattern="[0-9a-fA-F]{40}" className={`${input} font-mono`} /></label>
          <label className="text-xs text-zinc-400 sm:col-span-2">Reason<input name="reason" required minLength={3} maxLength={300} placeholder="Data loss bug in the billing migration (INC-412)" className={input} /></label>
          <div className="sm:col-span-2"><button type="submit" className="inline-flex min-h-9 items-center rounded-full bg-[#f3f3f3] px-4 text-sm text-black hover:bg-white">Block this release</button></div>
        </form>))}
    </section>
  );
}
