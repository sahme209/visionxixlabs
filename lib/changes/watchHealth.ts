/**
 * Watch health: is each watched cloud account actually sending its audit log to V19?
 *
 * Pure kernel. A watch that is set up but silent looks the same as a safe account,
 * so V19 says which watched environments have sent nothing recently. "Quiet" does not
 * mean broken (an account can be idle); it means "check the feed if changes do happen here".
 */

export type WatchState = "receiving" | "quiet" | "never";

export interface WatchedEnvironmentInput { id: string; name: string; tags: readonly string[] }
export interface WatchHealth { environmentId: string; environment: string; accounts: string[]; lastSeenAt: string | null; state: WatchState }

/** Days without any received change before a watched environment counts as quiet. */
export const QUIET_AFTER_DAYS = 7;

export function watchHealth(environments: readonly WatchedEnvironmentInput[], lastSeen: ReadonlyMap<string, Date>, now: Date): WatchHealth[] {
  const quietBefore = now.getTime() - QUIET_AFTER_DAYS * 86_400_000;
  const order: Record<WatchState, number> = { never: 0, quiet: 1, receiving: 2 };
  return environments
    .map((e) => ({ e, accounts: e.tags.filter((t) => t.startsWith("cloud:")).map((t) => t.slice("cloud:".length)).filter(Boolean) }))
    .filter(({ accounts }) => accounts.length > 0)
    .map(({ e, accounts }) => {
      const seen = lastSeen.get(e.id) ?? null;
      const state: WatchState = !seen ? "never" : seen.getTime() < quietBefore ? "quiet" : "receiving";
      return { environmentId: e.id, environment: e.name, accounts, lastSeenAt: seen ? seen.toISOString() : null, state };
    })
    .sort((a, b) => order[a.state] - order[b.state] || a.environment.localeCompare(b.environment));
}

/** A silent watch is announced again after this many days if it stays silent. */
export const SILENT_REMIND_DAYS = 30;
/** A newly set up (or retagged) environment gets this long to receive its first change before it is announced. */
export const NEVER_GRACE_HOURS = 24;

/**
 * Which silent watches to announce now (`change.watch_silent`). Once per silence: a watch is announced when it
 * first goes quiet (or never receives anything after the grace period), again only if it resumes and then goes
 * quiet again, or as a reminder every SILENT_REMIND_DAYS while it stays silent.
 */
export function silentWatchesToAnnounce(
  watches: readonly WatchHealth[],
  ctx: { updatedAt: ReadonlyMap<string, Date>; lastAnnouncedAt: ReadonlyMap<string, Date> },
  now: Date,
): WatchHealth[] {
  return watches.filter((w) => {
    if (w.state === "receiving") return false;
    if (w.state === "never") {
      const updated = ctx.updatedAt.get(w.environmentId);
      if (updated && now.getTime() - updated.getTime() < NEVER_GRACE_HOURS * 3_600_000) return false;
    }
    const last = ctx.lastAnnouncedAt.get(w.environmentId);
    if (!last) return true;
    if (w.lastSeenAt && last.getTime() < Date.parse(w.lastSeenAt)) return true;
    return now.getTime() - last.getTime() >= SILENT_REMIND_DAYS * 86_400_000;
  });
}
