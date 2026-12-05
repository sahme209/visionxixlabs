/**
 * Outage fallback (pure). What a protected release does when V19 itself can't answer.
 *
 * Without a fallback, a job that asks V19 for approval stops (fails closed) when V19 is unreachable, and a
 * GitHub environment that has the V19 App as a protection rule waits up to 30 days. Both are safe, but a
 * regulated team still has to ship an urgent fix while its approval system is down. An owner can opt in to a
 * fallback rule: "if V19 can't be reached for N minutes, let this release go and record it as an emergency
 * change". It is OFF unless an owner issues one.
 *
 * The rule must work while V19 is down, so V19 signs it (Ed25519, the same key as signed change records,
 * published at /api/trust/change-record-key) and the customer stores it as a CI secret. The gate script checks
 * the signature against the key the customer pinned, and that the rule names this repository and
 * environment and hasn't expired. When the gate uses it, the release is recorded as an emergency change that
 * an owner or admin must review afterwards, and it shows as an exception in the regulator pack until then.
 *
 * The fallback only covers V19 being unreachable (no answer, or a server error). A V19 that answers
 * "pending", "rejected", "expired" or refuses the key is not an outage, and the fallback never applies.
 */
import { createHash } from "node:crypto";
import { verifyChangeRecord, type ChangeRecordSignature, type ChangeRecordVerdict } from "@/lib/integrations/forgejo/changeRecordSigning";

export const FALLBACK_ENVIRONMENTS = ["development", "staging", "production"] as const;
export type FallbackEnvironment = (typeof FALLBACK_ENVIRONMENTS)[number];

export const MIN_WAIT_MINUTES = 5;
export const MAX_WAIT_MINUTES = 240;
export const DEFAULT_WAIT_MINUTES = 30;
export const MAX_VALID_DAYS = 90;
export const MAX_REPOSITORIES = 50;
/** Clock skew allowed between V19 and the CI runner when checking issuedAt. */
export const CLOCK_SKEW_MS = 5 * 60_000;

export const FALLBACK_RULE_FORMAT = "v19.outage_fallback_rule" as const;
export const SIGNED_FALLBACK_RULE_FORMAT = "v19.signed_outage_fallback_rule" as const;

export interface OutageFallbackRule {
  format: typeof FALLBACK_RULE_FORMAT;
  version: 1;
  ruleId: string;
  organizationId: string;
  /** owner/name, lower case. */
  repositories: string[];
  environments: FallbackEnvironment[];
  waitMinutes: number;
  issuedAt: string;
  expiresAt: string;
  issuedBy: string;
}

export interface FallbackRuleInput { repositories: string[]; environments: FallbackEnvironment[]; waitMinutes: number; validDays: number }

const REPO = /^[a-z0-9_.-]{1,100}\/[a-z0-9_.-]{1,100}$/;
const RULE_ID = /^ofr_[a-f0-9]{24}$/;

export type FallbackInputError = "repositories_required" | "invalid_repository" | "too_many_repositories" | "environments_required" | "invalid_environment" | "invalid_wait_minutes" | "invalid_valid_days";

/** An owner's form, checked. Repositories are de-duplicated and lower-cased; environments keep a fixed order. */
export function parseFallbackRuleInput(raw: unknown): { ok: true; value: FallbackRuleInput } | { ok: false; error: FallbackInputError } {
  const b = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const repoList = Array.isArray(b.repositories) ? b.repositories : typeof b.repositories === "string" ? b.repositories.split(/[\s,]+/) : [];
  const repositories = [...new Set(repoList.map((r) => (typeof r === "string" ? r.trim().toLowerCase().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "") : "")).filter(Boolean))];
  if (repositories.length === 0) return { ok: false, error: "repositories_required" };
  if (repositories.length > MAX_REPOSITORIES) return { ok: false, error: "too_many_repositories" };
  if (!repositories.every((r) => REPO.test(r))) return { ok: false, error: "invalid_repository" };
  const envList = Array.isArray(b.environments) ? b.environments : [];
  if (envList.length === 0) return { ok: false, error: "environments_required" };
  if (!envList.every((e) => (FALLBACK_ENVIRONMENTS as readonly unknown[]).includes(e))) return { ok: false, error: "invalid_environment" };
  const environments = FALLBACK_ENVIRONMENTS.filter((e) => envList.includes(e));
  const waitMinutes = b.waitMinutes === undefined ? DEFAULT_WAIT_MINUTES : b.waitMinutes;
  if (typeof waitMinutes !== "number" || !Number.isInteger(waitMinutes) || waitMinutes < MIN_WAIT_MINUTES || waitMinutes > MAX_WAIT_MINUTES) return { ok: false, error: "invalid_wait_minutes" };
  const validDays = b.validDays === undefined ? MAX_VALID_DAYS : b.validDays;
  if (typeof validDays !== "number" || !Number.isInteger(validDays) || validDays < 1 || validDays > MAX_VALID_DAYS) return { ok: false, error: "invalid_valid_days" };
  return { ok: true, value: { repositories: repositories.sort(), environments, waitMinutes, validDays } };
}

/** The rule's exact JSON text (stable key order). This text is what gets signed. */
export function buildFallbackRuleText(input: FallbackRuleInput & { ruleId: string; organizationId: string; issuedBy: string; now: Date }): string {
  const rule: OutageFallbackRule = {
    format: FALLBACK_RULE_FORMAT, version: 1, ruleId: input.ruleId, organizationId: input.organizationId,
    repositories: input.repositories, environments: input.environments, waitMinutes: input.waitMinutes,
    issuedAt: input.now.toISOString(), expiresAt: new Date(input.now.getTime() + input.validDays * 86_400_000).toISOString(), issuedBy: input.issuedBy,
  };
  return JSON.stringify(rule);
}

/** One line of JSON holding the exact rule text and its signature: the value of the V19_OUTAGE_FALLBACK secret. */
export function signedFallbackRuleFile(ruleText: string, signature: ChangeRecordSignature): string {
  return JSON.stringify({ format: SIGNED_FALLBACK_RULE_FORMAT, signature, rule: ruleText });
}

export function ruleSha256(ruleText: string): string {
  return createHash("sha256").update(ruleText, "utf8").digest("hex");
}

function parseRule(text: string): OutageFallbackRule | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  const r = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (!r || r.format !== FALLBACK_RULE_FORMAT || r.version !== 1) return null;
  if (typeof r.ruleId !== "string" || !RULE_ID.test(r.ruleId) || typeof r.organizationId !== "string" || !r.organizationId) return null;
  if (!Array.isArray(r.repositories) || !r.repositories.every((x) => typeof x === "string" && REPO.test(x))) return null;
  if (!Array.isArray(r.environments) || r.environments.length === 0 || !r.environments.every((x) => (FALLBACK_ENVIRONMENTS as readonly unknown[]).includes(x))) return null;
  if (typeof r.waitMinutes !== "number" || !Number.isInteger(r.waitMinutes) || r.waitMinutes < MIN_WAIT_MINUTES || r.waitMinutes > MAX_WAIT_MINUTES) return null;
  if (typeof r.issuedAt !== "string" || Number.isNaN(Date.parse(r.issuedAt)) || typeof r.expiresAt !== "string" || Number.isNaN(Date.parse(r.expiresAt))) return null;
  if (typeof r.issuedBy !== "string") return null;
  return r as unknown as OutageFallbackRule;
}

export type FallbackRuleVerdict =
  | { usable: true; rule: OutageFallbackRule; ruleText: string; sha256: string }
  | { usable: false; reason: "malformed" | "invalid_signature" | "unknown_key" | "not_yet_valid" | "expired" | "wrong_workspace" | "wrong_repository" | "wrong_environment" };

/**
 * Checks a signed rule file for one release. `trustedPublicKey` is V19's published key (base64, raw); a rule
 * signed by any other key is refused. The same check runs in the gate script (OpenSSL) and on the server.
 */
export function verifyFallbackRule(fileText: string, ctx: { trustedPublicKey: string; repository: string; environment: string; now: Date; organizationId?: string }): FallbackRuleVerdict {
  let file: Record<string, unknown>;
  try {
    const parsed = JSON.parse(fileText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { usable: false, reason: "malformed" };
    file = parsed as Record<string, unknown>;
  } catch { return { usable: false, reason: "malformed" }; }
  if (file.format !== SIGNED_FALLBACK_RULE_FORMAT || typeof file.rule !== "string" || !file.signature || typeof file.signature !== "object") return { usable: false, reason: "malformed" };
  const verdict: ChangeRecordVerdict = verifyChangeRecord(file.rule, file.signature as ChangeRecordSignature, ctx.trustedPublicKey);
  if (verdict === "unknown_key") return { usable: false, reason: "unknown_key" };
  if (verdict === "invalid") return { usable: false, reason: "invalid_signature" };
  if (verdict !== "valid") return { usable: false, reason: "malformed" };
  const rule = parseRule(file.rule);
  if (!rule) return { usable: false, reason: "malformed" };
  const t = ctx.now.getTime();
  if (Date.parse(rule.issuedAt) > t + CLOCK_SKEW_MS) return { usable: false, reason: "not_yet_valid" };
  if (Date.parse(rule.expiresAt) <= t) return { usable: false, reason: "expired" };
  if (ctx.organizationId && rule.organizationId !== ctx.organizationId) return { usable: false, reason: "wrong_workspace" };
  if (!rule.repositories.includes(ctx.repository.toLowerCase())) return { usable: false, reason: "wrong_repository" };
  if (!(rule.environments as string[]).includes(ctx.environment)) return { usable: false, reason: "wrong_environment" };
  return { usable: true, rule, ruleText: file.rule, sha256: ruleSha256(file.rule) };
}

/**
 * What the gate does next. Only continuous unreachability counts: `unreachableSinceMs` is the first failed call
 * since the last time V19 answered at all, and is null while V19 is answering (even with "pending").
 */
export type FallbackStep = "keep_waiting" | "allow_as_emergency" | "stop";
export function fallbackStep(input: { ruleUsable: boolean; waitMinutes: number; unreachableSinceMs: number | null; nowMs: number; deadlineMs: number }): FallbackStep {
  if (input.unreachableSinceMs !== null && input.ruleUsable && input.nowMs - input.unreachableSinceMs >= input.waitMinutes * 60_000) return "allow_as_emergency";
  return input.nowMs >= input.deadlineMs ? "stop" : "keep_waiting";
}

/** What the gate reports to V19 once it can reach it again. */
export interface EmergencyReport {
  rule: string;
  repository: string;
  environment: FallbackEnvironment;
  job: string;
  commit: string;
  ref: string;
  actor: string;
  runUrl: string;
  requestId: string | null;
  unreachableSince: string;
  allowedAt: string;
  lastError: string;
  outcome: "succeeded" | "failed" | "abandoned" | null;
  detail: string | null;
}

export type EmergencyReportError = "invalid_report";

const ISO = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null;
const text = (v: unknown, max: number, re?: RegExp) => typeof v === "string" && v.length > 0 && v.length <= max && (!re || re.test(v)) ? v : null;

export function parseEmergencyReport(raw: unknown): { ok: true; value: EmergencyReport } | { ok: false; error: EmergencyReportError; field: string } {
  const b = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const fail = (field: string) => ({ ok: false as const, error: "invalid_report" as const, field });
  const rule = text(b.rule, 16_000); if (!rule) return fail("rule");
  const repository = text(b.repository, 201); if (!repository || !REPO.test(repository.toLowerCase())) return fail("repository");
  if (!(FALLBACK_ENVIRONMENTS as readonly unknown[]).includes(b.environment)) return fail("environment");
  const job = text(b.job, 64, /^[a-z0-9][a-z0-9-]{0,63}$/); if (!job) return fail("job");
  const commit = text(b.commit, 40, /^[0-9a-f]{40}$/); if (!commit) return fail("commit");
  const runUrl = text(b.runUrl, 500, /^https?:\/\/[^\s]+$/); if (!runUrl) return fail("runUrl");
  const unreachableSince = ISO(b.unreachableSince); if (!unreachableSince) return fail("unreachableSince");
  const allowedAt = ISO(b.allowedAt); if (!allowedAt) return fail("allowedAt");
  if (Date.parse(allowedAt) < Date.parse(unreachableSince)) return fail("allowedAt");
  const requestId = b.requestId === null || b.requestId === undefined || b.requestId === "" ? null : text(b.requestId, 64, /^[A-Za-z0-9_-]+$/);
  if (requestId === null && b.requestId) return fail("requestId");
  const outcome = b.outcome === null || b.outcome === undefined || b.outcome === "" ? null : b.outcome;
  if (outcome !== null && !["succeeded", "failed", "abandoned"].includes(outcome as string)) return fail("outcome");
  return { ok: true, value: {
    rule, repository: repository.toLowerCase(), environment: b.environment as FallbackEnvironment, job, commit,
    ref: typeof b.ref === "string" ? b.ref.slice(0, 200) : "", actor: typeof b.actor === "string" ? b.actor.slice(0, 100) : "",
    runUrl, requestId, unreachableSince, allowedAt, lastError: typeof b.lastError === "string" ? b.lastError.slice(0, 200) : "",
    outcome: outcome as EmergencyReport["outcome"], detail: typeof b.detail === "string" ? b.detail.slice(0, 2000) : null,
  } };
}

/** One emergency change per run, job and environment, however often the gate reports it. */
export function emergencyDigest(organizationId: string, r: Pick<EmergencyReport, "runUrl" | "job" | "environment" | "commit">): string {
  return createHash("sha256").update(["outage_fallback", organizationId, r.runUrl, r.job, r.environment, r.commit].join("\n")).digest("hex");
}

/** Gateway request statuses for emergency changes made under an outage fallback rule. */
export const EMERGENCY_UNREVIEWED = "emergency_unreviewed" as const;
export const EMERGENCY_REVIEWED = "emergency_reviewed" as const;
export const OUTAGE_FALLBACK_DECISION = "outage_fallback" as const;
export const MIN_REVIEW_NOTE = 10;
