import "server-only";
import { prisma } from "@/lib/db";
import { encryptScopedCredential, decryptScopedCredential } from "@/lib/security/credentialVault";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { createGatewayRequest, getGatewayRequest, type GatewayCaller } from "@/lib/agentGateway/gatewayService";
import { reviewKubernetesChange } from "@/lib/reach/reachRead";
import { KUBE_VERDICT_LABEL, type KubeReviewReport } from "@/lib/kubeReview/kubeReviewKernel";
import { gateVaultContext, settleGate } from "./externalGateService";
import {
  KUBERNETES_GATE_LIFETIME_MS, KUBERNETES_SOURCE_LABEL, kubernetesAnswer, kubernetesExternalKey, kubernetesSummary, kubernetesTarget, kubernetesWorkloadKey,
  type KubernetesAnswer, type KubernetesWaiting,
} from "./kubernetesGate";

/**
 * IO boundary for Kubernetes gates (kernel: ./kubernetesGate.ts). The cluster asks; V19 opens one Agent gateway
 * request per workload, revision and step, decides it with the environment's own rules, and answers every later
 * question from the same gate row. Before opening the request V19 reads what the commit's manifests do to the
 * cluster (Kubernetes change review). A "stop" verdict refuses the rollout there and then: nobody can approve it,
 * the team fixes the change or changes the environment's k8s-block/k8s-warn/k8s-off tags.
 */

const PROVIDER = "kubernetes";
type GateRow = NonNullable<Awaited<ReturnType<typeof prisma.externalDeployGate.findFirst>>>;

async function audit(organizationId: string, kind: string, subjectId: string, summary: string) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "external_deploy_gate", subjectId, summary, actorUserId: null }); } catch { /* best-effort */ }
}

/** The commit this workload ran at when V19 last let it through, from that gate's stored question. */
async function lastApprovedCommit(organizationId: string, w: KubernetesWaiting): Promise<string | null> {
  try {
    const prior = await prisma.externalDeployGate.findMany({
      where: { organizationId, provider: PROVIDER, state: "reported", result: "succeeded", externalKey: { startsWith: `${kubernetesWorkloadKey(w)}@` } },
      orderBy: { reportedAt: "desc" }, take: 5, select: { externalKey: true, callbackEncrypted: true },
    });
    for (const p of prior) {
      try {
        const asked = JSON.parse(decryptScopedCredential(p.callbackEncrypted, gateVaultContext(organizationId, p.externalKey, PROVIDER))) as Partial<KubernetesWaiting>;
        if (typeof asked.commit === "string" && asked.commit && asked.repository === w.repository) return asked.commit;
      } catch { /* next */ }
    }
  } catch { /* fall back to the environment's last deploy */ }
  return null;
}

export interface KubernetesReviewOutcome { report: KubeReviewReport | null; note: string | null }

/** Reads the change review for a question that names a repository and commit; never throws. */
async function review(organizationId: string, w: KubernetesWaiting, env: { id: string; tags: string[] } | null): Promise<KubernetesReviewOutcome> {
  if (!w.repository || !w.commit) return { report: null, note: "No repository and commit given, so V19 could not read what the change does to the cluster." };
  try {
    const base = await lastApprovedCommit(organizationId, w);
    const read = await reviewKubernetesChange(organizationId, { repository: w.repository, head: w.commit, base, environmentId: env?.id ?? null, tags: env?.tags ?? [] });
    return "report" in read ? { report: read.report, note: null } : { report: null, note: read.note };
  } catch {
    return { report: null, note: "V19 could not read the change." };
  }
}

/** Sentence for the request summary: what the review found, or why it could not look. */
export function reviewSentence(r: KubernetesReviewOutcome): string {
  if (r.report) return `${KUBE_VERDICT_LABEL[r.report.verdict]} (Kubernetes change review). ${r.report.sentence}`;
  return `Kubernetes change review: not checked. ${r.note ?? ""}`.trim();
}

export type AskResult =
  | { ok: true; gate: GateRow; answer: KubernetesAnswer; created: boolean; review: KubernetesReviewOutcome | null }
  | { ok: false; error: string; status: number };

/**
 * The cluster asked about one rollout. Opens the gate on the first question, settles it, and answers.
 * Safe to call every few seconds: later questions only read.
 */
export async function askKubernetesGate(caller: GatewayCaller, w: KubernetesWaiting, query: { environment?: string | null }, now = new Date(), deps: { review?: typeof review } = {}): Promise<AskResult> {
  const environment = (query.environment?.trim().slice(0, 80) || null) ?? w.environment;
  if (!environment) return { ok: false, error: "environment_required", status: 400 };
  const externalKey = kubernetesExternalKey(w);

  let gate = await prisma.externalDeployGate.findUnique({ where: { provider_externalKey: { provider: PROVIDER, externalKey } } });
  let created = false;
  let reviewed: KubernetesReviewOutcome | null = null;
  // Two workspaces naming the same cluster/namespace/name are different clusters; keep each workspace's own key.
  if (gate && gate.organizationId !== caller.organizationId) return { ok: false, error: "rollout_belongs_to_another_workspace", status: 409 };

  if (!gate) {
    const env = await prisma.environment.findFirst({ where: { organizationId: caller.organizationId, OR: [{ name: environment }, { slug: environment }] }, select: { id: true, tags: true } }).catch(() => null);
    reviewed = await (deps.review ?? review)(caller.organizationId, w, env);
    const stop = reviewed.report?.verdict === "stop";
    const summary = `${kubernetesSummary(w, environment)} ${reviewSentence(reviewed)}`.slice(0, 2000);
    const request = await createGatewayRequest(caller, { agentName: w.source, actionKind: "deploy", environment, target: kubernetesTarget(w), summary }, now);
    if (!request.ok) return { ok: false, error: request.error, status: request.error === "too_many_pending_requests" ? 429 : 400 };
    const label = `${w.cluster} · ${w.namespace}/${w.name} · ${w.revision.slice(0, 24)}${w.step === "promotion" ? " · promotion" : ""}`.slice(0, 200);
    try {
      gate = await prisma.externalDeployGate.create({ data: {
        organizationId: caller.organizationId, apiKeyId: caller.apiKeyId, gatewayRequestId: request.request.id, provider: PROVIDER, externalKey,
        // Nothing secret: the question itself, kept so the next revision can be compared with this one.
        callbackEncrypted: encryptScopedCredential(JSON.stringify(w), gateVaultContext(caller.organizationId, externalKey, PROVIDER)),
        label, expiresAt: new Date(now.getTime() + KUBERNETES_GATE_LIFETIME_MS),
        ...(stop ? { state: "reported", result: "failed", reportedAt: now, lastError: "kubernetes_review_stop" } : {}),
      } });
      created = true;
    } catch {
      const raced = await prisma.externalDeployGate.findUnique({ where: { provider_externalKey: { provider: PROVIDER, externalKey } } });
      if (!raced || raced.organizationId !== caller.organizationId) return { ok: false, error: "gate_not_saved", status: 500 };
      gate = raced;
    }
    if (created) {
      await audit(caller.organizationId, "external_gate.opened", gate.id, `${KUBERNETES_SOURCE_LABEL[w.source]} rollout to ${environment} is waiting on V19 (${gate.label})`);
      if (stop && reviewed.report) {
        // Refused by the review: the request is closed so nobody approves a change the rules say must not go out as is.
        const rules = reviewed.report.findings.filter((f) => f.action === "block").map((f) => f.rule);
        await prisma.agentGatewayRequest.updateMany({
          where: { id: request.request.id, organizationId: caller.organizationId, status: "pending" },
          data: { status: "rejected", policyDecision: "deny", decidedAt: now, decisionNote: `Refused by the Kubernetes change review (${[...new Set(rules)].join(", ")}). Fix the change, or change this environment's k8s-block tags.`.slice(0, 1000) },
        }).catch(() => null);
        await audit(caller.organizationId, "kubernetes_gate.review_stopped", gate.id, `refused ${gate.label}: ${reviewed.report.sentence}`.slice(0, 500));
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
    if (gate.state === "waiting") waitReason = view?.mayProceed ? "lane_busy" : view?.reason ?? null;
    else refusal = view?.reason ?? null;
  }
  return { ok: true, gate, answer: kubernetesAnswer(gate, waitReason, refusal), created, review: reviewed };
}
