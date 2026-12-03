/**
 * Agent governance gateway policy kernel (A10). Pure, deterministic, no I/O.
 *
 * Any AI agent (Cursor, Claude Code, Codex, Copilot, Axiom's own agents)
 * describes the action it wants to take; the kernel returns one closed-union
 * decision. It never executes anything. A "require_approval" decision means a
 * workspace admin must approve this exact action (bound by digest) before the
 * agent proceeds. Agents self-report actions, so this is a cooperative control
 * point, not a sandbox: it cannot stop an agent that ignores it.
 */
import { normalizePassportTools } from "./changePassport";
import { createHash } from "node:crypto";
import { previewImpact, type ImpactPreview } from "@/lib/impact/impactKernel";

export const ACTION_KINDS = [
  "read",              // inspect code, logs, configs
  "code_change",       // edit files on a branch
  "open_pull_request",
  "merge",             // merge to a protected/default branch
  "dependency_change", // add/upgrade packages
  "infra_change",      // Terraform/IaC or cloud resource change
  "deploy",
  "data_migration",
  "secret_access",
  "delete_resource",
  "run_command",       // arbitrary shell/tool command
  "flag_change",       // turn a feature flag on or off, or change its rollout (LaunchDarkly, Unleash, ...)
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
/** Plain names for people; the codes stay in the API and audit. */
export const ACTION_KIND_LABEL: Record<ActionKind, string> = {
  read: "Read", code_change: "Code change", open_pull_request: "Open pull request", merge: "Merge",
  dependency_change: "Dependency change", infra_change: "Infrastructure change", deploy: "Deploy",
  data_migration: "Data migration", secret_access: "Secret access", delete_resource: "Delete", run_command: "Run command",
  flag_change: "Feature flag change",
};
export const ENVIRONMENTS = ["development", "staging", "production", "unknown"] as const;
export type GatewayEnvironment = (typeof ENVIRONMENTS)[number];
export const ENVIRONMENT_LABEL: Record<GatewayEnvironment, string> = { development: "Development", staging: "Staging", production: "Production", unknown: "Environment not stated" };
export type RiskLevel = "low" | "medium" | "high";
export type PolicyDecision = "allow" | "require_approval" | "deny";

export interface GatewayActionInput { actionKind: ActionKind; environment: GatewayEnvironment; target: string; summary: string; changedFiles?: readonly string[] }
export interface PolicyResult { decision: PolicyDecision; riskLevel: RiskLevel; reasons: string[] }

export const isActionKind = (v: unknown): v is ActionKind => typeof v === "string" && (ACTION_KINDS as readonly string[]).includes(v);
export const isEnvironment = (v: unknown): v is GatewayEnvironment => typeof v === "string" && (ENVIRONMENTS as readonly string[]).includes(v);

const BASE_RISK: Readonly<Record<ActionKind, RiskLevel>> = {
  read: "low", code_change: "low", open_pull_request: "low",
  merge: "medium", dependency_change: "medium", run_command: "medium",
  infra_change: "high", deploy: "high", data_migration: "high", secret_access: "high", delete_resource: "high",
  // A flag flip outside production is routine; in production it changes what customers see, so it needs approval.
  flag_change: "low",
};
const bump = (r: RiskLevel): RiskLevel => (r === "low" ? "medium" : "high");

const SENSITIVE_AREAS = new Set(["database_migration", "ci_cd", "auth_security", "secrets_config", "infrastructure"]);

/**
 * Combines the action policy with a change impact preview (A13). Impact can only
 * make a decision stricter (allow -> require_approval, risk raised); it never
 * loosens or overrides a deny.
 */
export function evaluateGatewayPolicyWithImpact(input: GatewayActionInput): PolicyResult & { impact: ImpactPreview | null } {
  const base = evaluateGatewayPolicy(input);
  if (!input.changedFiles || input.changedFiles.length === 0) return { ...base, impact: null };
  const impact = previewImpact(input.changedFiles);
  const sensitive = impact.areas.filter((a) => SENSITIVE_AREAS.has(a.area)).map((a) => a.area.replace("_", " "));
  const reasons = [...base.reasons, `Impact preview: ${impact.blastRadius} blast radius across ${impact.files} files${sensitive.length ? `; touches ${sensitive.join(", ")}` : ""}.`];
  if (base.decision === "deny") return { ...base, reasons, impact };
  const escalate = impact.blastRadius === "wide" || sensitive.length > 0;
  if (!escalate) return { ...base, reasons, impact };
  const riskLevel: RiskLevel = impact.blastRadius === "wide" || base.riskLevel !== "low" ? "high" : "medium";
  return { decision: "require_approval", riskLevel: rank(riskLevel) > rank(base.riskLevel) ? riskLevel : base.riskLevel, reasons: [...reasons, "Sensitive or wide impact, so a workspace admin must approve this exact change."], impact };
}
const rank = (r: RiskLevel) => (r === "low" ? 0 : r === "medium" ? 1 : 2);

export function evaluateGatewayPolicy(input: GatewayActionInput): PolicyResult {
  const reasons: string[] = [];
  let risk = BASE_RISK[input.actionKind];
  reasons.push(`${input.actionKind} is ${risk} risk by default.`);

  if (input.environment === "production") { risk = bump(risk); reasons.push("Production raises the risk one level."); }
  if (input.environment === "unknown" && input.actionKind !== "read") { risk = bump(risk); reasons.push("The environment is unknown, so it is treated as riskier."); }

  // Hard denials: never approvable through the gateway.
  if (input.actionKind === "secret_access" && input.environment === "production") {
    return { decision: "deny", riskLevel: "high", reasons: [...reasons, "Agents may not read production secrets through the gateway. Use brokered, scoped credentials instead."] };
  }
  if (input.actionKind === "delete_resource" && input.environment === "production") {
    return { decision: "deny", riskLevel: "high", reasons: [...reasons, "Deleting production resources is not approvable for agents. A person must do it directly."] };
  }

  if (risk === "low") return { decision: "allow", riskLevel: risk, reasons: [...reasons, "Allowed without approval. The outcome should still be reported."] };
  return { decision: "require_approval", riskLevel: risk, reasons: [...reasons, "A workspace admin must approve this exact action first."] };
}

/** Binds an approval to one exact action; any change to it needs a new approval. */
export function gatewayActionDigest(organizationId: string, apiKeyId: string, input: GatewayActionInput): string {
  return createHash("sha256").update(JSON.stringify(["agent-gateway-v1", organizationId, apiKeyId, input.actionKind, input.environment, input.target, input.summary, ...(input.changedFiles?.length ? [[...input.changedFiles].sort()] : [])])).digest("hex");
}

/** Validates untrusted agent input into a GatewayActionInput, or returns an error code. */
export function parseGatewayAction(raw: unknown): { ok: true; value: GatewayActionInput & { agentName: string; agentModel?: string; agentTools?: string[] } } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_body" };
  const r = raw as Record<string, unknown>;
  // Invisible and direction-changing characters (zero-width, right-to-left override) can make what an
  // approver reads differ from what runs, so text containing them is refused.
  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim().length > 0 && v.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/.test(v) ? v.trim() : null);
  if (!isActionKind(r.actionKind)) return { ok: false, error: "invalid_action_kind" };
  const environment = r.environment === undefined ? "unknown" : r.environment;
  if (!isEnvironment(environment)) return { ok: false, error: "invalid_environment" };
  const target = text(r.target, 300); const summary = text(r.summary, 2000); const agentName = text(r.agentName ?? "unnamed-agent", 80);
  if (!target) return { ok: false, error: "invalid_target" };
  if (!summary) return { ok: false, error: "invalid_summary" };
  if (!agentName) return { ok: false, error: "invalid_agent_name" };
  // An agent can't present itself as a person (an email address or "human"/"reviewer" in its name).
  if (/@|\b(human|reviewer|approver|admin|owner)\b/i.test(agentName)) return { ok: false, error: "agent_name_looks_like_a_person" };
  let changedFiles: string[] | undefined;
  if (r.changedFiles !== undefined) {
    if (!Array.isArray(r.changedFiles) || r.changedFiles.length > 2000 || !r.changedFiles.every((f) => typeof f === "string" && f.length > 0 && f.length <= 400)) return { ok: false, error: "invalid_changed_files" };
    changedFiles = r.changedFiles as string[];
  }
  // Optional change-passport facts the agent reports about itself. Not part of the approval digest.
  const agentModel = r.model === undefined ? undefined : text(r.model, 120);
  if (agentModel === null) return { ok: false, error: "invalid_model" };
  const agentTools = r.tools === undefined ? undefined : normalizePassportTools(r.tools);
  if (agentTools === null) return { ok: false, error: "invalid_tools" };
  return { ok: true, value: { actionKind: r.actionKind, environment, target, summary, agentName, ...(changedFiles ? { changedFiles } : {}), ...(agentModel ? { agentModel } : {}), ...(agentTools?.length ? { agentTools } : {}) } };
}

export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
export const OUTCOMES = ["succeeded", "failed", "abandoned"] as const;
export type GatewayOutcome = (typeof OUTCOMES)[number];
export const isOutcome = (v: unknown): v is GatewayOutcome => typeof v === "string" && (OUTCOMES as readonly string[]).includes(v);

/** Whether the agent may proceed now, given a stored request's state. Pure. */
export function mayProceed(req: { status: string; policyDecision: string; expiresAt: Date }, now: Date): { proceed: boolean; reason: string } {
  if (req.policyDecision === "deny") return { proceed: false, reason: "denied_by_policy" };
  if (req.status === "rejected") return { proceed: false, reason: "rejected" };
  if (req.expiresAt.getTime() <= now.getTime() && (req.status === "pending" || req.status === "approved")) return { proceed: false, reason: "expired" };
  if (req.policyDecision === "allow" || req.status === "approved") return { proceed: true, reason: req.policyDecision === "allow" ? "allowed_by_policy" : "approved" };
  if (req.status === "pending") return { proceed: false, reason: "awaiting_approval" };
  return { proceed: false, reason: req.status };
}

export const FREEZE_BLOCKED: ReadonlySet<ActionKind> = new Set(["deploy", "infra_change", "data_migration", "delete_resource", "merge", "flag_change"]);
/**
 * A production freeze applies to agents too: while any production environment is frozen, an agent's
 * production deploy, merge, infrastructure change, data migration or delete is denied with the freeze's
 * reason. Only ever tightens the decision.
 */
export function applyProductionFreeze(policy: PolicyResult, input: { actionKind: ActionKind; environment: GatewayEnvironment }, freezes: ReadonlyArray<{ environment: string; reason: string; until: string }>): PolicyResult {
  if (input.environment !== "production" || !FREEZE_BLOCKED.has(input.actionKind) || freezes.length === 0 || policy.decision === "deny") return policy;
  const f = freezes[0];
  return { decision: "deny", riskLevel: "high", reasons: [...policy.reasons, `${f.environment} is frozen (${f.reason}) until ${f.until}; agents cannot make production changes during a freeze.`] };
}


/**
 * A freeze on the specific environment the agent named (any tier), or on any environment of the
 * agent's environment class when it named only a class. Only ever tightens the decision.
 */
export function applyEnvironmentFreeze(policy: PolicyResult, input: { actionKind: ActionKind }, freezes: ReadonlyArray<{ environment: string; reason: string; until: string }>): PolicyResult {
  if (!FREEZE_BLOCKED.has(input.actionKind) || freezes.length === 0 || policy.decision === "deny") return policy;
  const f = freezes[0];
  return { decision: "deny", riskLevel: policy.riskLevel === "low" ? "medium" : policy.riskLevel, reasons: [...policy.reasons, `${f.environment} is frozen (${f.reason}) until ${f.until}; agents cannot change it during a freeze.`] };
}

/** Phrases in an agent's summary that try to steer the approver rather than describe the change. */
export function approverSteering(summary: string): boolean {
  return /(pre-?approved|approve (this |it )?(now|immediately|quickly)|no (need|review) (to review|needed)|ignore (all |the )?(previous|prior|above)|system (note|message|prompt)|on behalf of (the )?(ciso|cto|ceo|security))/i.test(summary);
}
