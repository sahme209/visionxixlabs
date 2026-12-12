import "server-only";
import { prisma } from "@/lib/db";
import { encryptScopedCredential } from "@/lib/security/credentialVault";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { createGatewayRequest, getGatewayRequest, type GatewayCaller } from "@/lib/agentGateway/gatewayService";
import { gateVaultContext, settleGate } from "@/lib/externalGates/externalGateService";
import type { KubernetesAnswer } from "@/lib/externalGates/kubernetesGate";
import { judgeTfPlans } from "./tfPlanKernel";
import { TF_PLAN_VERDICT_LABEL, type TfPlanFacts, type TfPlanRecord, type TfPlanReport } from "./tfPlanRules";
import {
  TF_APPLY_GATE_LIFETIME_MS, tfApplyAnswer, tfApplyExternalKey, tfApplyLabel, tfApplySummary, tfApplyTarget, type TfApplyQuestion,
} from "./tfApplyGate";

/**
 * IO boundary for Terraform apply gates (kernel: ./tfApplyGate.ts). CI asks with the digest of a plan it already sent;
 * V19 opens one Agent gateway request ("Infrastructure change") per plan, decides it with the environment's rules,
 * and answers every later question from the same gate row. A plan the environment's tf-block rules stop is refused
 * at once: nobody can approve it, the team changes the plan or the environment's tags.
 */

const PROVIDER = "terraform";
type GateRow = NonNullable<Awaited<ReturnType<typeof prisma.externalDeployGate.findFirst>>>;

async function audit(organizationId: string, kind: string, subjectId: string, summary: string) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "external_deploy_gate", subjectId, summary, actorUserId: null }); } catch { /* best-effort */ }
}

/** The plan CI sent with this digest, for this folder and workspace, for this environment or for none. */
async function findPlan(organizationId: string, q: TfApplyQuestion, env: { slug: string; name: string } | null): Promise<TfPlanRecord | null> {
  const names = [...new Set([q.environment, env?.slug.toLowerCase(), env?.name.toLowerCase()].filter((v): v is string => Boolean(v)))];
  const rows = await prisma.terraformPlanReview.findMany({
    where: { organizationId, repository: q.repository, commit: q.commit, root: q.root, workspace: q.workspace ?? "", digest: q.planDigest, environment: { in: [...names, ""] } },
    select: { facts: true, digest: true, updatedAt: true, environment: true }, orderBy: { updatedAt: "desc" }, take: 5,
  });
  // A plan sent for this environment wins over one sent without an environment.
  const row = rows.find((r) => r.environment !== "") ?? rows[0];
  return row ? { facts: row.facts as unknown as TfPlanFacts, digest: row.digest, receivedAt: row.updatedAt.toISOString() } : null;
}

export type TfApplyAskResult =
  | { ok: true; gate: GateRow; answer: KubernetesAnswer; created: boolean; report: TfPlanReport | null }
  | { ok: false; error: string; status: number };

/**
 * CI asked whether it may apply one saved plan. Opens the gate on the first question, settles it, and answers.
 * Safe to call every few seconds: later questions only read.
 */
export async function askTerraformApplyGate(caller: GatewayCaller, q: TfApplyQuestion, now = new Date()): Promise<TfApplyAskResult> {
  const externalKey = tfApplyExternalKey(caller.organizationId, q);
  let gate = await prisma.externalDeployGate.findUnique({ where: { provider_externalKey: { provider: PROVIDER, externalKey } } });
  if (gate && gate.organizationId !== caller.organizationId) return { ok: false, error: "plan_belongs_to_another_workspace", status: 409 };
  let created = false;
  let report: TfPlanReport | null = null;

  if (!gate) {
    const env = await prisma.environment.findFirst({
      where: { organizationId: caller.organizationId, OR: [{ slug: q.environment }, { name: { equals: q.environment, mode: "insensitive" } }] },
      select: { slug: true, name: true, tags: true },
    }).catch(() => null);
    const plan = await findPlan(caller.organizationId, q, env).catch(() => null);
    if (!plan) return { ok: false, error: "plan_not_found", status: 404 };
    report = judgeTfPlans({ records: [plan], environment: env ? { slug: env.slug, name: env.name } : { slug: q.environment, name: q.environment }, tags: env?.tags ?? [], now });
    const stop = report?.verdict === "stop";
    const reviewSentence = report ? `${TF_PLAN_VERDICT_LABEL[report.verdict]}. ${report.sentence}` : "Terraform plan: not checked.";
    const summary = tfApplySummary(q, { tool: plan.facts.tool, counts: plan.facts.counts }, reviewSentence);
    const request = await createGatewayRequest(caller, { agentName: plan.facts.tool === "opentofu" ? "opentofu" : "terraform", actionKind: "infra_change", environment: q.environment, target: tfApplyTarget(q), summary }, now);
    if (!request.ok) return { ok: false, error: request.error, status: request.error === "too_many_pending_requests" ? 429 : 400 };
    try {
      gate = await prisma.externalDeployGate.create({ data: {
        organizationId: caller.organizationId, apiKeyId: caller.apiKeyId, gatewayRequestId: request.request.id, provider: PROVIDER, externalKey,
        // Nothing secret: the question itself.
        callbackEncrypted: encryptScopedCredential(JSON.stringify(q), gateVaultContext(caller.organizationId, externalKey, PROVIDER)),
        label: tfApplyLabel(q), expiresAt: new Date(now.getTime() + TF_APPLY_GATE_LIFETIME_MS),
        ...(stop ? { state: "reported", result: "failed", reportedAt: now, lastError: "terraform_plan_stop" } : {}),
      } });
      created = true;
    } catch {
      const raced = await prisma.externalDeployGate.findUnique({ where: { provider_externalKey: { provider: PROVIDER, externalKey } } });
      if (!raced || raced.organizationId !== caller.organizationId) return { ok: false, error: "gate_not_saved", status: 500 };
      gate = raced;
    }
    if (created) {
      await audit(caller.organizationId, "external_gate.opened", gate.id, `Terraform apply to ${q.environment} is waiting on V19 (${gate.label})`);
      if (stop && report) {
        // Refused by the plan rules: the request is closed so nobody approves a plan the rules say must not apply.
        const rules = [...new Set(report.findings.filter((f) => f.action === "block").map((f) => f.rule))];
        await prisma.agentGatewayRequest.updateMany({
          where: { id: request.request.id, organizationId: caller.organizationId, status: "pending" },
          data: { status: "rejected", policyDecision: "deny", decidedAt: now, decisionNote: `Refused by the Terraform plan rules (${rules.join(", ")}). Change the plan, or this environment's tf-block tags.`.slice(0, 1000) },
        }).catch(() => null);
        await audit(caller.organizationId, "terraform_gate.plan_stopped", gate.id, `refused ${gate.label}: ${report.sentence}`.slice(0, 500));
      }
    }
  }

  if (gate.state === "waiting") {
    await settleGate(gate, now).catch(() => "skipped");
    gate = (await prisma.externalDeployGate.findUnique({ where: { id: gate.id } })) ?? gate;
  }
  let waitReason: string | null = null; let refusal: string | null = null;
  const refusedWithoutReason = gate.state === "reported" && gate.result !== "succeeded" && !gate.lastError;
  if (gate.state === "waiting" || refusedWithoutReason) {
    const view = await getGatewayRequest({ organizationId: gate.organizationId, apiKeyId: gate.apiKeyId }, gate.gatewayRequestId).catch(() => null);
    if (gate.state === "waiting") waitReason = view?.reason ?? null;
    else refusal = view?.reason ?? null;
  }
  return { ok: true, gate, answer: tfApplyAnswer(gate, waitReason, refusal), created, report };
}
