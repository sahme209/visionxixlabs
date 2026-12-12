// Sample answers for On-call, V19 Secrets, V19 Flags and Agent goals (Northwind Bank only; nothing leaves the browser).
const now = Date.now();
const at = (min: number) => new Date(now + min * 60_000).toISOString();
const envs = [
  { id: "env_prod", slug: "production", name: "Production", tier: "prod" },
  { id: "env_stage", slug: "staging", name: "Staging", tier: "stage" },
  { id: "env_dev", slug: "development", name: "Development", tier: "dev" },
];

const page = (id: string, status: string, min: number, users: string[], title: string, severity: string, cause: string, ack?: string) => ({
  id, status, stepIndex: status === "triggered" ? 1 : 0, triggeredAt: at(-min), nextEscalationAt: status === "triggered" ? at(6) : null,
  currentUserIds: users, acknowledgedByUserId: ack ?? null, acknowledgedAt: ack ? at(-min + 4) : null, resolvedAt: status === "resolved" ? at(-min + 50) : null,
  canAcknowledge: status === "triggered" && users.includes("u_alex"),
  incident: { id: `inc_${id}`, title, severity, status: status === "resolved" ? "resolved" : "open", summary: null, externalUrl: null },
  cause: { label: cause, pullRequestUrl: null, workflowUrl: null },
  events: [
    { kind: "triggered", userIds: [], channel: null, detail: null, at: at(-min) },
    { kind: "notified", userIds: users, channel: "desktop", detail: null, at: at(-min) },
    ...(status === "triggered" ? [{ kind: "escalated", userIds: ["u_alex"], channel: "email", detail: "Step 2 after 10 min", at: at(-min + 10) }] : []),
    ...(ack ? [{ kind: "acknowledged", userIds: [ack], channel: "desktop", detail: null, at: at(-min + 4) }] : []),
  ],
});
const pages = [
  page("pg1", "triggered", 14, ["u_sam", "u_alex"], "Checkout payments failing for some card types", "critical", "payments-api v2.14.0 to Production by Priya Shah (commit 4f1c2b9)"),
  page("pg2", "acknowledged", 95, ["u_jordan"], "Statement render running 40 minutes late", "high", "ledger-sync v1.10.0 to Production by Jordan Lee", "u_jordan"),
  page("pg3", "resolved", 60 * 26, ["u_priya"], "Card portal 503s after theme update", "high", "card-portal v3.4.0 to Production by Sam Okafor", "u_priya"),
];

const secret = (id: string, name: string, env: string, scope: string, tier: string | null, version: number, rotateEveryDays: number | null, rotation: any, consumers: any[], extra: any = {}) => ({
  id, name, reference: `secret://${name}`, environmentId: env, scope, tier, description: "", version, fingerprint: hex(id, 0),
  updatedAt: at(-60 * 24 * 12), lastReadAt: at(-35), rotateEveryDays, rotation,
  versions: Array.from({ length: version }, (_, i) => ({ version: version - i, fingerprint: hex(id, i), source: i === 0 ? "rotated" : "set", changeId: null, createdAt: at(-60 * 24 * (12 + i * 30)), retiredAt: i === 0 ? null : at(-60 * 24 * (12 + (i - 1) * 30)), restorable: i === 1, current: i === 0 })),
  consumers, rotationComplete: consumers.every((c: any) => c.current), pending: null, reusedInNonProduction: false, ...extra,
});
const hex = (id: string, i: number) => { let h = 2166136261 >>> 0; for (const c of id + ":" + i) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } let g = Math.imul(h ^ 0x9e3779b9, 2246822519) >>> 0; return "fp_" + h.toString(16).padStart(8, "0") + g.toString(16).padStart(8, "0"); };
const use = (kind: string, label: string, version: number, current: boolean, min: number) => ({ kind, key: label, label, lastRunId: `run_${label}`, version, lastUsedAt: at(-min), current });
const secrets = [
  secret("s1", "payments_db_password", "env_prod", "environment", "prod", 4, 90, { status: "ok", dueAt: at(60 * 24 * 78), daysLeft: 78 }, [use("hosting", "payments-api", 4, true, 35), use("batch", "ledger_sync_nightly", 3, false, 60 * 9)]),
  secret("s2", "issuer_gateway_key", "env_prod", "environment", "prod", 2, 30, { status: "overdue", dueAt: at(-60 * 24 * 3), daysLeft: -3 }, [use("hosting", "payments-api", 2, true, 35)]),
  secret("s3", "statement_signing_key", "env_prod", "environment", "prod", 1, 180, { status: "due_soon", dueAt: at(60 * 24 * 6), daysLeft: 6 }, [use("batch", "statement_render", 1, true, 60 * 5)]),
  secret("s4", "card_portal_session_key", "env_stage", "environment", "stage", 1, null, { status: "no_policy", dueAt: null, daysLeft: null }, [use("hosting", "card-portal", 1, true, 80)]),
];
const pending = { id: "sr1", name: "issuer_gateway_key", environmentId: "env_prod", scope: "environment", action: "set", fingerprint: "fp_9e1d07c4b2a83f5", rollbackToVersion: null, reason: "Quarterly rotation, issuer asked for a new key", status: "awaiting_approval", changeId: "chg_1", approvalRequestId: "ap9", governedBy: "Production approval rule", blockedReason: null, blockedDetail: null, appliedVersion: null, requestedBy: "Priya Shah", createdAt: at(-50), completedAt: null };
(secrets[1] as any).pending = pending;

const flip = (id: string, env: string, enabled: boolean, status: string, plan: string, pct: number | null, extra: any = {}) => ({ id, environment: env, enabled, onVariant: "on", offVariant: "off", plan, autoRevert: true, reason: "", status, currentPercent: pct, scheduledFor: null, nextStepAt: null, holdReason: null, blockedReason: null, blockedDetail: null, revertedReason: null, createdAt: at(-120), ...extra });
const flagEnv = (id: string, name: string, slug: string, tier: string, enabled: boolean, pct: number, summary: string, openFlip: any = null) => ({ environmentId: id, environment: name, slug, tier, state: { enabled, onVariant: "on", offVariant: "off", rolloutPercent: pct }, summary, openFlip });
const flags = [
  { id: "f1", key: "new-checkout-flow", name: "New checkout flow", description: "Single-page checkout for card payments.", type: "boolean", variants: { on: true, off: false }, defaultOnVariant: "on", defaultOffVariant: "off",
    environments: [
      flagEnv("env_prod", "Production", "production", "prod", true, 10, "On for 10% · next step 50% in 9 min", flip("ff1", "Production", true, "rolling_out", "10% → 50% → 100%, 15 min apart", 10, { nextStepAt: at(9), reason: "Ship single-page checkout" })),
      flagEnv("env_stage", "Staging", "staging", "stage", true, 100, "On for everyone"),
      flagEnv("env_dev", "Development", "development", "dev", true, 100, "On for everyone"),
    ],
    recentFlips: [flip("ff1", "Production", true, "rolling_out", "10% → 50% → 100%, 15 min apart", 10, { reason: "Ship single-page checkout" }), flip("ff0", "Staging", true, "applied", "100%", 100, { createdAt: at(-60 * 24) })] },
  { id: "f2", key: "instant-card-freeze", name: "Instant card freeze", description: "Customers freeze a card from the app.", type: "boolean", variants: { on: true, off: false }, defaultOnVariant: "on", defaultOffVariant: "off",
    environments: [
      flagEnv("env_prod", "Production", "production", "prod", false, 0, "Off · turned back by V19 Watch 2 h ago"),
      flagEnv("env_stage", "Staging", "staging", "stage", true, 100, "On for everyone"),
      flagEnv("env_dev", "Development", "development", "dev", true, 100, "On for everyone"),
    ],
    recentFlips: [flip("ff2", "Production", true, "reverted", "25% → 100%", 25, { revertedReason: "V19 Watch: Card API: 2 checks have failed the last two runs.", createdAt: at(-150) })] },
  { id: "f3", key: "fx-rate-cache", name: "FX rate cache", description: "Serve FX rates from the 60-second cache.", type: "boolean", variants: { on: true, off: false }, defaultOnVariant: "on", defaultOffVariant: "off",
    environments: [
      flagEnv("env_prod", "Production", "production", "prod", false, 0, "Off · waiting for approval", flip("ff3", "Production", true, "awaiting_approval", "100%", null, { reason: "Cut FX lookups at peak" })),
      flagEnv("env_stage", "Staging", "staging", "stage", true, 100, "On for everyone"),
      flagEnv("env_dev", "Development", "development", "dev", false, 0, "Off"),
    ],
    recentFlips: [] },
];

const goal = (id: string, title: string, status: string, legs: number, plan: Array<[string, string]>, last: string, usage: any, mine = true) => ({
  id, title, goal: title, repositoryFullName: "northwind-bank/payments-api", status, legs, plan: plan.map(([text, s]) => ({ text, status: s })), lastSummary: last,
  startedAt: at(-75), deadlineAt: at(45), finishedAt: status === "active" || status === "waiting_person" ? null : at(-5), conversationId: `conv_${id}`, createdByUserId: "u_alex", usage, mine,
});
const goals = [
  goal("g1", "Get the failing card tests on v19/issuer-timeouts green and open a pull request", "active", 4,
    [["Reproduce the 3 failing tests in a sandbox run", "completed"], ["Raise the issuer client timeout to 2 s", "completed"], ["Run tests and type check again", "in_progress"], ["Open a pull request with the evidence", "pending"]],
    "Two of three tests pass after the timeout change. Running the full suite and the type check in a sandbox run now.", { modelCalls: 14, inputTokens: 182000, outputTokens: 9400, model: "claude-haiku-4.5" }),
  goal("g2", "Update the statement render job to the new PDF library", "waiting_person", 6,
    [["Upgrade the PDF library on v19/pdf-upgrade", "completed"], ["Fix the two changed calls", "completed"], ["Change the CI workflow to install fonts", "in_progress"]],
    "GOAL BLOCKED: the CI workflow needs a fonts step. That is a CI/CD file, so I proposed the change in this goal's chat for you to approve.", { modelCalls: 21, inputTokens: 240000, outputTokens: 15100, model: null }),
];

const ltNow = Date.now();
const ltAt = (min: number) => new Date(ltNow + min * 60_000).toISOString();
const liveTruthServices = [
  { serviceId: "lt1", service: "payments-api", environmentId: "env-prod", environmentName: "Production", repositoryFullName: "northwind/payments-api",
    source: { host: "payments.northwind.example", versionUrl: "https://payments.northwind.example/version", headerName: null },
    truth: { verdict: "serving_previous", reason: null, claimedSha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", servedSha: "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b", checkedAt: ltAt(-2),
      sentence: "V19 deployed 4f1c2b9 38 minutes ago, but the service still answers 9a8b7c6, the release before (checked 2 minutes ago)." },
    claimedSince: ltAt(-38), history: [{ at: ltAt(-2), verdict: "serving_previous", servedSha: "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b", claimedSha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b" }] },
  { serviceId: "lt2", service: "card-portal", environmentId: "env-prod", environmentName: "Production", repositoryFullName: "northwind/card-portal",
    source: { host: "cards.northwind.example", versionUrl: "https://cards.northwind.example/api/version", headerName: null },
    truth: { verdict: "matches", reason: null, claimedSha: "c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4", servedSha: "c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4", checkedAt: ltAt(-4),
      sentence: "Serving c3d2e1f, the commit V19 deployed (checked 4 minutes ago)." },
    claimedSince: ltAt(-60 * 26), history: [] },
  { serviceId: "lt3", service: "ledger-sync", environmentId: "env-stg", environmentName: "Staging", repositoryFullName: "northwind/ledger-sync",
    source: { host: "ledger-staging.northwind.example", versionUrl: "https://ledger-staging.northwind.example/healthz", headerName: "x-commit-sha" },
    truth: { verdict: "matches", reason: null, claimedSha: "7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8d", servedSha: "7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8d", checkedAt: ltAt(-6),
      sentence: "Serving 7e6d5c4, the commit V19 deployed (checked 6 minutes ago)." },
    claimedSince: ltAt(-60 * 5), history: [] },
];

export const UPGRADE_DATA = {
  getOnCall: {
    canManage: true, me: "u_alex", pagingEnabled: true, now: at(0),
    members: [
      { id: "u_alex", name: "Alex Rivera", email: "alex.rivera@northwind.example" }, { id: "u_priya", name: "Priya Shah", email: "priya.shah@northwind.example" },
      { id: "u_sam", name: "Sam Okafor", email: "sam.okafor@northwind.example" }, { id: "u_jordan", name: "Jordan Lee", email: "jordan.lee@northwind.example" },
    ],
    schedules: [
      { id: "sc1", name: "Payments primary", timeZone: "America/New_York", shiftHours: 168, participantUserIds: ["u_sam", "u_priya", "u_alex"],
        now: { userId: "u_sam", source: "rotation", from: at(-60 * 24 * 2), until: at(60 * 24 * 5) }, next: [{ userId: "u_priya", from: at(60 * 24 * 5), until: at(60 * 24 * 12) }, { userId: "u_alex", from: at(60 * 24 * 12), until: at(60 * 24 * 19) }], overrides: [] },
      { id: "sc2", name: "Batch and data", timeZone: "America/New_York", shiftHours: 24, participantUserIds: ["u_jordan", "u_priya"],
        now: { userId: "u_jordan", source: "override", from: at(-60 * 3), until: at(60 * 9) }, next: [{ userId: "u_priya", from: at(60 * 9), until: at(60 * 33) }], overrides: [{ id: "ov1", userId: "u_jordan", startsAt: at(-60 * 3), endsAt: at(60 * 9) }] },
    ],
    policies: [{ id: "po1", name: "Production incidents", severities: ["critical", "high"], repeatTimes: 1, steps: [{ afterMinutes: 0, target: { kind: "schedule", id: "sc1" } }, { afterMinutes: 10, target: { kind: "user", id: "u_alex" } }] }],
    pages, myPages: [pages[0]],
  },
  getSecrets: {
    enabled: true, canManage: false, environments: envs, secrets, requests: [pending],
    counts: { secrets: 4, overdue: 1, dueSoon: 1, staleConsumers: 1, awaitingApproval: 1, reused: 0 },
    limits: { maxSecrets: 200, rollbackDays: 30, lookbackDays: 30 },
  },
  getFlags: { canChange: true, flags },
  listAgentGoals: { enabled: true, goals },
  liveTruth: { services: liveTruthServices },
  rollbackConfig: {"report": {"verdict": "config_changed", "headline": "Rolling back to 3f2a91c redeploys its code, but 2 settings stay as they are now.", "variables": "restored", "items": [{"kind": "secret", "id": "secret:env-prod:PAYMENTS_DB_PASSWORD", "name": "PAYMENTS_DB_PASSWORD", "environmentId": "env-prod", "state": "changed", "thenVersion": 3, "nowVersion": 5, "restorable": true, "why": "3f2a91c ran with version 3; the rollback will read version 5."}, {"kind": "flag", "id": "flag:new-checkout-flow", "key": "new-checkout-flow", "name": "New checkout flow", "state": "changed", "then": {"enabled": false, "onVariant": "on", "offVariant": "off", "rolloutPercent": 0}, "now": {"enabled": true, "onVariant": "on", "offVariant": "off", "rolloutPercent": 100}, "restorable": true, "why": "When 3f2a91c went live it was off (serves off); it is on for everyone (serves on) now, and the rollback leaves it that way."}], "unchangedSecrets": 1, "unchangedFlags": 0, "migrations": {"state": "read", "base": "3f2a91c8d4e5f60718293a4b5c6d7e8f90a1b2c3", "head": "9c4d7e1a2b3c4d5e6f708192a3b4c5d6e7f80910", "undo": {"verdict": "old_code_breaks", "files": [{"path": "db/migrations/0042_drop_legacy_email.sql", "state": "read", "note": null, "edited": false, "statements": 1}], "findings": [{"file": "db/migrations/0042_drop_legacy_email.sql", "line": 1, "kind": "destroys", "statement": "ALTER TABLE users DROP COLUMN email", "object": "users.email", "why": "Drops column email from users. Older code that reads or writes it will fail, and the data in it is gone.", "saferWay": "Stop using the column in one release, then drop it in a later one."}], "counts": {"safe": 0, "tightens": 0, "rewrites": 0, "renames": 0, "destroys": 1, "unknown": 0}, "sentence": "Roll back to 3f2a91c will not undo this: drops column email from users. Older code that reads or writes it will fail, and the data in it is gone."}, "sentence": "Roll back to 3f2a91c will not undo this: drops column email from users. Older code that reads or writes it will fail, and the data in it is gone."}}, "canRestoreSecrets": true, "canRestoreFlags": true},
};
