import type { ReachData } from "../reach";

/** A deploy of acme/web to Production: two apps, a tenant label, secrets, a flag, tests, code and history. */
export function reachFixture(over: Partial<ReachData> = {}): ReachData {
  return {
    subject: { kind: "deploy", id: "apr_1", repository: "acme/web", commit: "b".repeat(40), requestedAt: "2026-12-06T10:00:00.000Z" },
    environment: { id: "env_prod", name: "Production", tier: "prod" },
    apps: [{ id: "tgt_1", name: "Web", domains: ["app.acme.com"], instances: 3, liveCommit: "a".repeat(40), liveSince: "2026-12-05T09:00:00.000Z", server: "prod-1", gradual: true }],
    customers: [{ key: "tenant", value: "acme-bank" }, { key: "region", value: "us-east" }],
    secrets: [
      { name: "DATABASE_URL", version: 4, shared: false, rotatedAt: "2026-10-01T00:00:00.000Z", rotateEveryDays: 30, lastUsedAt: "2026-12-05T09:00:00.000Z", lastUsedBy: "Web in Production" },
      { name: "STRIPE_KEY", version: 1, shared: true, rotatedAt: "2026-12-01T00:00:00.000Z", rotateEveryDays: null, lastUsedAt: null, lastUsedBy: null },
    ],
    flags: [{ key: "new-checkout", name: "New checkout", enabled: true, rolloutPercent: 25, updatedAt: "2026-12-04T12:00:00.000Z" }],
    runners: [{ kind: "server", name: "prod-1", state: "active", at: "2026-12-06T09:59:00.000Z", detail: null }, { kind: "tests", name: "V19 Runner tests", state: "succeeded", at: "2026-12-06T09:30:00.000Z", detail: "Took 312 s" }],
    code: { state: "read", base: "a".repeat(40), files: 14, areas: [{ area: "database_migration", files: 1 }, { area: "frontend", files: 9 }, { area: "tests", files: 4 }], rollback: "needs_plan", note: null },
    history: [
      { id: "r3", commit: "a".repeat(40), at: "2026-12-05T09:00:00.000Z", by: "Dana Park", outcome: "clean", incidents: [], rolledBackAt: null, healthFailure: null, note: null },
      { id: "r2", commit: "c".repeat(40), at: "2026-12-03T09:00:00.000Z", by: "Dana Park", outcome: "incident", incidents: [{ title: "Checkout 500s", severity: "high", reportedAt: "2026-12-03T09:20:00.000Z", resolvedAt: "2026-12-03T10:05:00.000Z", status: "resolved" }], rolledBackAt: null, healthFailure: null, note: null },
      { id: "r1", commit: "d".repeat(40), at: "2026-12-01T09:00:00.000Z", by: "V19, by itself", outcome: "rolled_back", incidents: [], rolledBackAt: "2026-12-01T09:12:00.000Z", healthFailure: null, note: null },
    ],
    digest: "f".repeat(64),
    readAt: "2026-12-06T10:01:00.000Z",
    ...over,
  };
}
