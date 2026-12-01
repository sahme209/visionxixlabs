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
