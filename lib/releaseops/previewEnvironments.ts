/**
 * Preview environments: a short-lived environment for each open pull request (Octopus "ephemeral
 * environments", Harness "preview environments"). When a pull request is opened or receives a push,
 * V19 creates a dev-tier environment for it, points it at the repository's own deploy workflow and
 * deploys the pull request's branch there. When the pull request closes, or nothing has been deployed
 * for the rule's time to live, the environment is closed: it keeps its history but takes no new
 * deployments. Tearing down the running resources stays in the customer's workflow (for example a job
 * on `pull_request: closed`), because V19 only dispatches workflows through the governed path.
 *
 * Safety:
 * - Only pull requests whose branch lives in the same repository deploy. A fork's pull request never
 *   deploys anything, because its code is untrusted.
 * - Only deliveries from a GitHub App installation the rule's workspace owns are read.
 * - Each deploy goes through one API key with an explicit `deploy:request` scope, as that key's owner,
 *   through the same governed path as POST /api/v1/deployments: every gate applies, with no bypass.
 * - Creating the environment is a configuration change made in the name of the person who created
 *   the rule; it needs them to still be an owner or admin and pauses while Governance is enrolled.
 * - A workspace caps how many previews are open at once per rule.
 *
 * This file holds the pure event reading and decisions; the orchestrators take their I/O as
 * dependencies so they can be tested without a database or GitHub.
 */

export const MAX_PREVIEW_RULES = 30;
export const PREVIEW_TAG = "preview";
export const PREVIEW_CLOSED_TAG = "preview:closed";
export const DEFAULT_TTL_HOURS = 72;
export const DEFAULT_MAX_ACTIVE = 10;
const HOUR = 3_600_000;

export interface PreviewFacts {
  action: "update" | "close";
  repositoryFullName: string;
  pullRequestNumber: number;
  headRef: string;
  headSha: string;
  installationId: string;
  labels: string[];
}

export interface PreviewRule {
  id: string;
  organizationId: string;
  repositoryFullName: string;
  workflowFile: string;
  apiKeyId: string;
  requiredLabel: string | null;
  ttlHours: number;
  maxActive: number;
  createdByUserId: string;
}

export interface PreviewRow {
  id: string;
  ruleId: string;
  organizationId: string;
  pullRequestNumber: number;
  environmentId: string;
  status: string;
  lastDeployedSha: string | null;
  expiresAt: Date;
}

const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,200}$/;
const LABEL = /^[^\u0000-\u001f]{1,50}$/;
const UPDATE_ACTIONS = new Set(["opened", "reopened", "synchronize", "labeled", "ready_for_review"]);

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function validBranch(b: string): boolean {
  return BRANCH.test(b) && !b.includes("..") && !b.startsWith("-") && !b.startsWith("/") && !b.endsWith("/") && !b.endsWith(".lock");
}

/** Read a `pull_request` delivery into preview facts, or null when no preview should react to it. */
export function readPreviewEvent(eventKind: string, payload: unknown): PreviewFacts | null {
  if (eventKind !== "pull_request") return null;
  const p = obj(payload);
  const pr = obj(p?.pull_request);
  if (!p || !pr) return null;
  const action = p.action === "closed" ? "close" : typeof p.action === "string" && UPDATE_ACTIONS.has(p.action) ? "update" : null;
  if (!action) return null;
  const repositoryFullName = obj(p.repository)?.full_name;
  const id = obj(p.installation)?.id;
  const installationId = typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? String(id) : null;
  const number = pr.number;
  if (typeof repositoryFullName !== "string" || !REPO.test(repositoryFullName) || !installationId) return null;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1) return null;
  const head = obj(pr.head);
  const headRepo = obj(head?.repo)?.full_name;
  // A fork's pull request never deploys: its branch lives in a repository the workspace doesn't control.
  if (typeof headRepo !== "string" || headRepo.toLowerCase() !== repositoryFullName.toLowerCase()) return null;
  const headRef = head?.ref, headSha = head?.sha;
  if (typeof headRef !== "string" || !validBranch(headRef) || typeof headSha !== "string" || !SHA.test(headSha)) return null;
  const labels = Array.isArray(pr.labels) ? pr.labels.map((l) => obj(l)?.name).filter((n): n is string => typeof n === "string") : [];
  return { action, repositoryFullName, pullRequestNumber: number, headRef, headSha, installationId, labels };
}

/** A small stable hash, so two repositories with the same name prefix never share a preview slug. */
function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0").slice(0, 4);
}

/** The environment slug for one pull request: `pr-<number>-<repo>-<hash>`, at most 32 characters. */
export function previewSlug(repositoryFullName: string, pullRequestNumber: number): string {
  const repoName = (repositoryFullName.split("/")[1] ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const head = `pr-${pullRequestNumber}-`;
  const tail = `-${shortHash(repositoryFullName.toLowerCase())}`;
  const room = Math.max(0, 32 - head.length - tail.length);
  const middle = repoName.slice(0, room).replace(/-+$/, "");
  return middle ? `${head}${middle}${tail}` : `${head}${tail.slice(1)}`;
}

/** The idempotency key for one rule, pull request and commit: a GitHub redelivery never deploys twice. */
export function previewIdempotencyKey(ruleId: string, pullRequestNumber: number, headSha: string): string {
  return `preview:${ruleId}:${pullRequestNumber}:${headSha}`;
}

export interface PreviewRuleDraft { workflowFile: string; requiredLabel: string; ttlHours: string; maxActive: string }

/** Problems with a new rule, in plain words; empty when it can be saved. */
export function validatePreviewRule(d: PreviewRuleDraft): string[] {
  const issues: string[] = [];
  const file = d.workflowFile.replace(/^\/?\.github\/workflows\//, "");
  if (!/^[A-Za-z0-9._-]{1,100}\.ya?ml$/.test(file)) issues.push("Enter the deploy workflow's file name, such as deploy-preview.yml.");
  if (d.requiredLabel !== "" && !LABEL.test(d.requiredLabel)) issues.push("A label is up to 50 characters.");
  const ttl = Number(d.ttlHours);
  if (!/^\d{1,3}$/.test(d.ttlHours) || ttl < 1 || ttl > 720) issues.push("Close idle previews after 1 to 720 hours.");
  const max = Number(d.maxActive);
  if (!/^\d{1,2}$/.test(d.maxActive) || max < 1 || max > 50) issues.push("Allow 1 to 50 open previews.");
  return issues;
}

export type PreviewDecision =
  | { kind: "deploy"; reopen: boolean; create: boolean }
  | { kind: "skip"; reason: "label_missing" | "up_to_date" | "limit_reached" };

/** What one rule does with one pull request update. */
export function decidePreviewUpdate(rule: PreviewRule, existing: PreviewRow | null, facts: PreviewFacts, openCount: number): PreviewDecision {
  if (rule.requiredLabel && !facts.labels.includes(rule.requiredLabel)) return { kind: "skip", reason: "label_missing" };
  if (existing && existing.status === "open") {
    if (existing.lastDeployedSha === facts.headSha) return { kind: "skip", reason: "up_to_date" };
    return { kind: "deploy", reopen: false, create: false };
  }
  // A new preview, or one that closed (expired) and gets a new push: it counts toward the limit again.
  if (openCount >= rule.maxActive) return { kind: "skip", reason: "limit_reached" };
  return { kind: "deploy", reopen: existing !== null, create: existing === null };
}

export function previewExpiry(rule: Pick<PreviewRule, "ttlHours">, now: Date): Date {
  return new Date(now.getTime() + rule.ttlHours * HOUR);
}

/** Plain-words label for a preview's last outcome. */
export function describePreviewOutcome(outcome: string | null): string {
  if (!outcome) return "Not deployed yet";
  const known: Record<string, string> = {
    dispatched: "Deployment started",
    pr_closed: "Closed with the pull request",
    expired: "Closed after its time to live",
    label_missing: "Waiting for the label",
    limit_reached: "Too many open previews",
    environment_unavailable: "The environment could not be created",
    slug_taken: "An environment with this name already exists",
    deploy_approval_required: "Waiting for approval of this commit",
    outside_change_window: "Outside the change window",
    deployment_freeze_active: "Deployments are frozen",
    api_key_unusable: "API key revoked, expired or without deploy scope",
    deploy_failed: "Could not be started",
  };
  return known[outcome] ?? `Refused: ${outcome.replace(/_/g, " ")}`;
}

export type EnsureResult = { ok: true; environmentId: string; slug: string } | { ok: false; reason: string };

export interface PreviewDeps {
  workspacesForInstallation(installationId: string): Promise<string[]>;
  rulesFor(organizationIds: string[], repositoryFullName: string): Promise<PreviewRule[]>;
  previewFor(ruleId: string, pullRequestNumber: number): Promise<PreviewRow | null>;
  openCount(ruleId: string): Promise<number>;
  /** Create (or reopen) the pull request's environment and its workflow target. */
  ensureEnvironment(rule: PreviewRule, facts: PreviewFacts, existing: PreviewRow | null): Promise<EnsureResult>;
  deploy(rule: PreviewRule, environmentId: string, facts: PreviewFacts, idempotencyKey: string): Promise<{ outcome: string; executionId?: string; commitSha?: string }>;
  recordDeploy(rule: PreviewRule, facts: PreviewFacts, environmentId: string, result: { outcome: string; commitSha: string; executionId?: string }, expiresAt: Date): Promise<void>;
  recordSkip(rule: PreviewRule, existing: PreviewRow | null, facts: PreviewFacts, outcome: string): Promise<void>;
  close(preview: PreviewRow, reason: "pr_closed" | "expired"): Promise<void>;
  now(): Date;
}

export interface PreviewResult { ruleId: string; pullRequestNumber: number; outcome: string }

/** Handle one `pull_request` delivery for every matching rule. Never throws; each rule is independent. */
export async function handlePreviewDelivery(eventKind: string, payload: unknown, deps: PreviewDeps): Promise<PreviewResult[]> {
  const facts = readPreviewEvent(eventKind, payload);
  if (!facts) return [];
  let rules: PreviewRule[];
  try {
    const orgs = await deps.workspacesForInstallation(facts.installationId);
    if (orgs.length === 0) return [];
    rules = (await deps.rulesFor(orgs, facts.repositoryFullName)).filter((r) => orgs.includes(r.organizationId) && r.repositoryFullName.toLowerCase() === facts.repositoryFullName.toLowerCase());
  } catch {
    return [];
  }
  const results: PreviewResult[] = [];
  for (const rule of rules.slice(0, MAX_PREVIEW_RULES)) {
    let outcome: string;
    try {
      outcome = await handleOne(rule, facts, deps);
    } catch {
      outcome = "deploy_failed";
    }
    results.push({ ruleId: rule.id, pullRequestNumber: facts.pullRequestNumber, outcome });
  }
  return results;
}

async function handleOne(rule: PreviewRule, facts: PreviewFacts, deps: PreviewDeps): Promise<string> {
  const existing = await deps.previewFor(rule.id, facts.pullRequestNumber);
  if (facts.action === "close") {
    if (!existing || existing.status !== "open") return "not_open";
    await deps.close(existing, "pr_closed");
    return "pr_closed";
  }
  const decision = decidePreviewUpdate(rule, existing, facts, existing?.status === "open" ? 0 : await deps.openCount(rule.id));
  if (decision.kind === "skip") {
    if (decision.reason !== "up_to_date") await deps.recordSkip(rule, existing, facts, decision.reason).catch(() => undefined);
    return decision.reason;
  }
  const env = await deps.ensureEnvironment(rule, facts, existing);
  if (!env.ok) {
    await deps.recordSkip(rule, existing, facts, env.reason).catch(() => undefined);
    return env.reason;
  }
  let result: { outcome: string; executionId?: string; commitSha?: string };
  try {
    result = await deps.deploy(rule, env.environmentId, facts, previewIdempotencyKey(rule.id, facts.pullRequestNumber, facts.headSha));
  } catch {
    result = { outcome: "deploy_failed" };
  }
  await deps.recordDeploy(rule, facts, env.environmentId, { outcome: result.outcome, commitSha: result.commitSha ?? facts.headSha, ...(result.executionId ? { executionId: result.executionId } : {}) }, previewExpiry(rule, deps.now())).catch(() => undefined);
  return result.outcome;
}

/** Close every open preview past its time to live. Never throws; returns how many closed. */
export async function expirePreviews(deps: { expiredOpen(now: Date): Promise<PreviewRow[]>; close: PreviewDeps["close"]; now(): Date }): Promise<{ closed: number; failed: number }> {
  let rows: PreviewRow[];
  try { rows = await deps.expiredOpen(deps.now()); } catch { return { closed: 0, failed: 0 }; }
  let closed = 0, failed = 0;
  for (const row of rows) {
    try { await deps.close(row, "expired"); closed++; } catch { failed++; }
  }
  return { closed, failed };
}
