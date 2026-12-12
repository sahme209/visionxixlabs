/**
 * Terraform gap 2: a person approves the exact plan, then CI applies only that plan.
 *
 * The flow, in the customer's CI (the V19 Terraform deploy template does all of it):
 *   1. terraform plan -out=v19.tfplan
 *   2. POST /api/v1/terraform/plans with `terraform show -json v19.tfplan` (gap 1): V19 keeps the facts and answers
 *      the plan's digest.
 *   3. POST /api/v1/gates/terraform naming that digest, again every few seconds until V19 answers approved or refused.
 *      The first question opens one Agent gateway request ("Infrastructure change") under the environment's rules,
 *      with the plan in plain words; a plan the environment's tf-block rules stop is refused at once.
 *   4. Before applying, CI turns v19.tfplan into JSON again and checks it is byte for byte what it sent. Then
 *      `terraform apply v19.tfplan`, and nothing else.
 *
 * One approval covers one plan: a new plan (new commit, new state, new variables) has a new digest and asks again.
 * Honesty: V19 never runs Terraform. It can say which plan a person approved; it can't see what CI applies. The
 * template checks the plan file before applying; a pipeline that skips that check is not covered. No I/O here.
 */
import { kubernetesAnswer, type KubernetesAnswer } from "@/lib/externalGates/kubernetesGate";
import { normaliseRoot } from "./tfPlanKernel";
import { tfPlanCountsWords, type TfPlanCounts } from "./tfPlanRules";

export interface TfApplyQuestion {
  repository: string;
  commit: string;
  /** Folder Terraform ran in, "." for the repository root. */
  root: string;
  /** null = default workspace. */
  workspace: string | null;
  /** V19 environment slug or name the plan is for. Required: an approval is always for one environment. */
  environment: string;
  /** The digest V19 answered when CI sent the plan. */
  planDigest: string;
  /** The V19 deployment this run belongs to, when V19 dispatched it. */
  execution: string | null;
}

export type TfApplyQuestionError =
  | "invalid_body" | "invalid_repository" | "invalid_commit" | "invalid_root" | "invalid_workspace"
  | "environment_required" | "invalid_environment" | "invalid_plan_digest" | "invalid_execution";

const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const NAME = /^[A-Za-z0-9._-]{1,90}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const EXECUTION = /^[A-Za-z0-9_-]{1,64}$/;

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Body CI sends: {repository, commit, root?, workspace?, environment, planDigest, execution?}. Same names as the plan upload. */
export function parseTfApplyQuestion(raw: unknown): { ok: true; value: TfApplyQuestion } | { ok: false; error: TfApplyQuestionError } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_body" };
  const b = raw as Record<string, unknown>;
  const repository = text(b.repository);
  if (!REPOSITORY.test(repository) || repository.includes("..")) return { ok: false, error: "invalid_repository" };
  const commit = text(b.commit).toLowerCase();
  if (!COMMIT.test(commit)) return { ok: false, error: "invalid_commit" };
  const root = normaliseRoot(b.root);
  if (!root) return { ok: false, error: "invalid_root" };
  const ws = text(b.workspace);
  if (ws && ws !== "default" && !NAME.test(ws)) return { ok: false, error: "invalid_workspace" };
  const environment = text(b.environment);
  if (!environment) return { ok: false, error: "environment_required" };
  if (!NAME.test(environment)) return { ok: false, error: "invalid_environment" };
  const planDigest = text(b.planDigest).toLowerCase();
  if (!DIGEST.test(planDigest)) return { ok: false, error: "invalid_plan_digest" };
  const execution = text(b.execution);
  if (execution && !EXECUTION.test(execution)) return { ok: false, error: "invalid_execution" };
  return { ok: true, value: { repository, commit, root, workspace: ws && ws !== "default" ? ws : null, environment: environment.toLowerCase(), planDigest, execution: execution || null } };
}

/** Where the plan applies, without the plan: the same folder, workspace and environment. */
export const tfApplyPlaceKey = (organizationId: string, q: Pick<TfApplyQuestion, "repository" | "root" | "workspace" | "environment">) =>
  `${organizationId}:${q.repository}/${q.root}#${q.workspace ?? "default"}@${q.environment}`;

/** One question per plan. Workspace-scoped, because the gate key is unique across V19. */
export const tfApplyExternalKey = (organizationId: string, q: TfApplyQuestion) => `${tfApplyPlaceKey(organizationId, q)}:${q.planDigest}`;

export function tfApplyPlace(q: Pick<TfApplyQuestion, "repository" | "root" | "workspace">): string {
  return `${q.repository}${q.root === "." ? "" : `/${q.root}`}${q.workspace ? ` (workspace ${q.workspace})` : ""}`;
}

export function tfApplyTarget(q: TfApplyQuestion): string {
  return `Terraform apply ${tfApplyPlace(q)} @${q.commit.slice(0, 12)}, plan ${q.planDigest.slice(0, 12)}`.slice(0, 300);
}

export function tfApplyLabel(q: TfApplyQuestion): string {
  return `${tfApplyPlace(q)} · ${q.environment} · plan ${q.planDigest.slice(0, 12)}`.slice(0, 200);
}

/** What the approver reads first: what applies, where, and that approving covers this plan only. */
export function tfApplySummary(q: TfApplyQuestion, plan: { tool: "terraform" | "opentofu"; counts: TfPlanCounts } , reviewSentence: string): string {
  const tool = plan.tool === "opentofu" ? "OpenTofu" : "Terraform";
  return `${tool} wants to apply a saved plan of ${tfApplyPlace(q)} at commit ${q.commit.slice(0, 12)} to ${q.environment}: ${tfPlanCountsWords(plan.counts)}. ${reviewSentence} Approving lets CI apply this plan only (plan ${q.planDigest.slice(0, 12)}); a new plan asks again.`.slice(0, 2000);
}

/** What V19 tells CI: the gate answer, worded for an apply. */
export function tfApplyAnswer(gate: { state: string; result: string | null; lastError: string | null }, waitReason: string | null, refusal: string | null = null): KubernetesAnswer {
  const a = kubernetesAnswer(gate, waitReason, refusal);
  if (a.decision === "approved") return { ...a, message: "Approved in V19. Apply exactly this plan." };
  if (a.decision === "refused") return { ...a, message: `Not approved in V19 (${a.reason.replace(/_/g, " ")}). Do not apply this plan.` };
  return a;
}

/** V19 keeps a plan question open for a day: after that the plan was made against older state anyway. */
export const TF_APPLY_GATE_LIFETIME_MS = 24 * 60 * 60 * 1000;
