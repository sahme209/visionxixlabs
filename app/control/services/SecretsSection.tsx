import { prisma } from "@/lib/db";
import { MAX_RELEASE_SECRETS, MAX_SECRET_VALUE_BYTES } from "@/lib/releaseops/releaseSecrets";
import { secretsEnabled } from "@/lib/secrets/secretsKernel";

const RESULT: Record<string, string> = {
  saved: "Secret saved. Point a variable at it as secret://v19/<name>, with the name in lowercase as listed below.",
  replaced: "Secret replaced. Deployments from now on read the new value.",
  deleted: "Secret deleted. Deployments whose variables point at it will report it as missing.",
  limit: `This workspace has the most secrets allowed (${MAX_RELEASE_SECRETS}). Delete one first.`,
  invalid_name: "Use a name of letters, digits, dots, dashes and underscores, starting with a letter or digit (up to 63 characters).",
  invalid_value: "Enter a value.",
  value_too_large: `A secret can be at most ${MAX_SECRET_VALUE_BYTES / 1024} KB.`,
  invalid: "That request couldn't be read. Nothing was changed.",
  not_found: "That secret or environment no longer exists.",
  unavailable: "The secret could not be saved right now. Nothing was changed.",
  moved: "Secrets are changed on the Secrets page now, so each change is versioned and passes your approvals. Nothing was changed here.",
};
const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";

/** The built-in secrets store. Names and dates only: values are never shown again once saved. */
export async function SecretsSection({ organizationId, canManage, result }: { organizationId: string; canManage: boolean; result: string | null }) {
  if (secretsEnabled()) {
    return (
      <section id="secrets" aria-labelledby="secrets-heading" className="mt-8 rounded-xl border border-white/8 p-4">
        <h2 id="secrets-heading" className="text-base font-medium">Secrets</h2>
        <p className="mt-1 max-w-2xl text-sm text-zinc-400">Built-in secrets live on their own page now: each change is a numbered version, production changes pass your approvals, and you can see which deployments and apps still run an old value. Secrets saved here before keep working unchanged.</p>
        {result === "moved" && <p role="status" className="mt-2 text-sm text-zinc-300">{RESULT.moved}</p>}
        <a href="/control/secrets" className="cockpit-btn mt-3 inline-flex">Open Secrets</a>
      </section>
    );
  }
  const [rows, environments] = await Promise.all([
    prisma.releaseSecret.findMany({ where: { organizationId }, orderBy: [{ name: "asc" }, { environmentId: "asc" }], take: MAX_RELEASE_SECRETS, select: { id: true, name: true, environmentId: true, updatedAt: true, lastReadAt: true } }).catch(() => null),
    prisma.environment.findMany({ where: { organizationId }, orderBy: { displayOrder: "asc" }, take: 200, select: { id: true, name: true } }).catch(() => []),
  ]);
  const envName = new Map(environments.map((e) => [e.id, e.name]));
  const message = result ? RESULT[result] ?? null : null;
  return (
    <section id="secrets" aria-labelledby="secrets-heading" className="mt-8 rounded-xl border border-white/8 p-4">
      <h2 id="secrets-heading" className="text-base font-medium">Secrets</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">Keep deployment secrets in V19 when you don&apos;t have your own secret manager.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>Values are encrypted and never shown again. Point a variable at one as <code>secret://v19/&lt;name&gt;</code>; a running deployment reads only the secrets its variables point at, with an API key that has the <code>secrets:read</code> permission, and every read is in the audit log. A secret for one environment takes the place of the same name for every environment. Names are saved in lowercase, so DB_PASSWORD is saved as <code>db_password</code> and referenced as <code>secret://v19/db_password</code>.</p></details>
      {message && <p role="status" className="mt-2 text-sm text-zinc-300">{message}</p>}
      {rows === null ? <p role="status" className="cockpit-unread mt-3">Secrets could not be read.</p> : rows.length === 0 ? <p className="cockpit-empty-line mt-3">No secrets saved.</p> : (
        <ul className="mt-3 divide-y divide-white/[0.07] rounded-lg border border-white/8 text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
              <div>
                <span className="font-mono text-xs text-zinc-100">secret://v19/{r.name}</span>
                <span className="block text-xs text-zinc-400">{r.environmentId ? envName.get(r.environmentId) ?? "Removed environment" : "Every environment"} · updated {r.updatedAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · {r.lastReadAt ? `last read ${r.lastReadAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : "not read yet"}</span>
              </div>
              {canManage && <form method="post" action="/api/control/services/secrets"><input type="hidden" name="action" value="delete" /><input type="hidden" name="id" value={r.id} /><button type="submit" className="cockpit-btn cockpit-btn-sm">Delete</button></form>}
            </li>))}
        </ul>)}
      {canManage && (
        <form method="post" action="/api/control/services/secrets" autoComplete="off" className="mt-4 grid max-w-2xl gap-3 sm:grid-cols-2">
          <input type="hidden" name="action" value="set" />
          <label className="text-xs text-zinc-400">Name<input name="name" required maxLength={63} pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,62}" placeholder="db_password" title="Saved in lowercase: DB_PASSWORD becomes db_password" className={`${input} font-mono`} /></label>
          <label className="text-xs text-zinc-400">Environment<select name="environmentId" className={input}><option value="">Every environment</option>{environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
          <label className="text-xs text-zinc-400 sm:col-span-2">Value (saving the same name and environment replaces it)<textarea name="value" required spellCheck={false} autoComplete="off" className={`${input} min-h-16 font-mono`} /></label>
          <div className="sm:col-span-2"><button type="submit" className="cockpit-btn cockpit-btn-primary">Save secret</button></div>
        </form>)}
    </section>
  );
}
