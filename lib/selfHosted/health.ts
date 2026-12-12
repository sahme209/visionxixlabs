/**
 * Health of a self-hosted V19 server, for Kubernetes probes, load balancers and operators (pure).
 *
 * live:  the process answers. Never touches the database, so a database blip never restarts pods.
 * ready: the database answers and this version's migrations are all applied. A database that has
 *        migrations this version doesn't know is NOT a reason to stop serving: that is the old
 *        version during a rolling upgrade, after the new version's (online-safe) migrations ran,
 *        and taking it out of service then is exactly the downtime rolling upgrades avoid.
 *        A version whose own migrations are missing must never serve on that database.
 */

export interface MigrationState {
  readonly applied: readonly string[];
  readonly inImage: readonly string[] | null; // null: this server can't read its migration folder
}

export type Readiness =
  | { ready: true; note: "up_to_date" | "database_newer" | "migrations_not_readable" }
  | { ready: false; reason: "database_unreachable" | "migrations_pending" };

export function readiness(dbOk: boolean, state: MigrationState | null): Readiness {
  if (!dbOk || !state) return { ready: false, reason: "database_unreachable" };
  if (!state.inImage) return { ready: true, note: "migrations_not_readable" };
  const applied = new Set(state.applied);
  if (state.inImage.some((n) => !applied.has(n))) return { ready: false, reason: "migrations_pending" };
  const mine = new Set(state.inImage);
  return { ready: true, note: state.applied.some((n) => !mine.has(n)) ? "database_newer" : "up_to_date" };
}

export function migrationSummary(state: MigrationState | null) {
  if (!state) return null;
  const applied = new Set(state.applied);
  const mine = state.inImage ? new Set(state.inImage) : null;
  return {
    applied: state.applied.length,
    inImage: state.inImage?.length ?? null,
    pending: state.inImage ? state.inImage.filter((n) => !applied.has(n)) : null,
    newerThanImage: mine ? state.applied.filter((n) => !mine.has(n)).length : null,
    head: state.applied.length ? [...state.applied].sort().at(-1) : null,
  };
}
