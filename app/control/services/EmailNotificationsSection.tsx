import { prisma } from "@/lib/db";
import { ALL_ENVIRONMENTS, RELEASE_EMAIL_EVENTS, RELEASE_EMAIL_EVENT_LABELS } from "@/lib/releaseops/releaseEmailNotifications";

const RESULT: Record<string, string> = {
  saved: "Saved. V19 will email you when these happen.",
  removed: "Stopped. V19 won't email you about that scope any more.",
  limit: "You have the most email subscriptions allowed (50). Remove one first.",
  invalid: "Choose an environment and at least one event.",
  not_found: "That environment no longer exists.",
  unavailable: "Your email settings could not be saved right now. Nothing was changed.",
};

/** The signed-in member's own release emails. Every member manages their own; nobody can subscribe someone else. */
export async function EmailNotificationsSection({ organizationId, userId, result }: { organizationId: string; userId: string; result: string | null }) {
  const [rows, environments, user] = await Promise.all([
    prisma.releaseEmailSubscription.findMany({ where: { organizationId, userId }, orderBy: { createdAt: "asc" }, take: 50, select: { environmentId: true, events: true } }).catch(() => null),
    prisma.environment.findMany({ where: { organizationId }, orderBy: { displayOrder: "asc" }, take: 200, select: { id: true, name: true } }).catch(() => []),
    prisma.user.findFirst({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } }).catch(() => null),
  ]);
  const envName = new Map(environments.map((e) => [e.id, e.name]));
  const message = result ? RESULT[result] ?? null : null;
  return (
    <section id="email-notifications" aria-labelledby="email-notifications-heading" className="mt-10 rounded-xl border border-white/8 p-4">
      <h2 id="email-notifications-heading" className="text-base font-medium">Email notifications</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">Get an email when a deployment succeeds or fails, or when one needs your approval, for every environment or just one. These are your own settings: V19 only emails your verified address{user?.email ? ` (${user.email})` : ""}, once per event. Approval emails go only to people who can approve that environment.</p>
      {user && !user.emailVerifiedAt && <p role="status" className="mt-2 text-sm text-amber-200">Verify your email address first; V19 doesn&apos;t send release emails to an unverified address.</p>}
      {message && <p role="status" className="mt-2 text-sm text-zinc-300">{message}</p>}
      {rows === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Your email settings could not be read.</p> : rows.length === 0 ? <p className="mt-3 text-sm text-zinc-400">You get no release emails.</p> : (
        <ul className="mt-3 divide-y divide-white/[0.07] rounded-lg border border-white/8 text-sm">
          {rows.map((r) => (
            <li key={r.environmentId || "all"} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
              <div>
                <span className="text-zinc-100">{r.environmentId === ALL_ENVIRONMENTS ? "Every environment" : envName.get(r.environmentId) ?? "Removed environment"}</span>
                <span className="block text-xs text-zinc-400">{RELEASE_EMAIL_EVENTS.filter((e) => r.events.includes(e)).map((e) => RELEASE_EMAIL_EVENT_LABELS[e]).join(" · ")}</span>
              </div>
              <form method="post" action="/api/control/services/email-notifications"><input type="hidden" name="action" value="remove" /><input type="hidden" name="environmentId" value={r.environmentId} /><button type="submit" className="rounded-full border border-white/15 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5">Stop</button></form>
            </li>))}
        </ul>)}
      <form method="post" action="/api/control/services/email-notifications" className="mt-4 grid max-w-2xl gap-3">
        <input type="hidden" name="action" value="save" />
        <label className="text-xs text-zinc-400">Environment<select name="environmentId" className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100"><option value="">Every environment</option>{environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <fieldset className="text-xs text-zinc-400"><legend>Email me when</legend>
          {RELEASE_EMAIL_EVENTS.map((e) => <label key={e} className="mt-1 flex items-center gap-2 text-sm text-zinc-200"><input type="checkbox" name="events" value={e} defaultChecked={e !== "deploy_succeeded"} />{RELEASE_EMAIL_EVENT_LABELS[e]}</label>)}
        </fieldset>
        <div><button type="submit" className="inline-flex min-h-9 items-center rounded-full bg-[#f3f3f3] px-4 text-sm text-black hover:bg-white">Save email settings</button></div>
      </form>
    </section>
  );
}
