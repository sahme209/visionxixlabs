import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { agentCredentialEligibility, buildClaims, DEFAULT_AUDIENCE } from "@/lib/credentials/deployToken";
import { signDeployToken } from "@/lib/credentials/credentialSigner";
import { changeWindowGate } from "@/lib/releaseops/releaseGates";
import { archivedTenantOf } from "@/lib/releaseops/archivedTenant";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { getGatewayRequest, type GatewayCaller } from "./gatewayService";

/**
 * Key broker (IO boundary). After a person approves an agent's exact action, the agent asks for a
 * credential instead of holding a cloud key. V19 issues ONE short-lived OpenID Connect token for the
 * request's environment, with subject `org:<org>:env:<slug>:agent`, which the customer's cloud
 * exchanges for temporary credentials on a role that trusts only that subject. The environment's own
 * gates (freeze, change window, archived tenant, production error budget) apply at issue time.
 * One token per request: the claim is a unique row, so a second call is refused even under a race.
 */
export type AgentCredentialResult =
  | { ok: true; data: { token: string; expiresAt: string; subject: string; audience: string; issuer: string; environment: string } }
  | { ok: false; status: number; error: string; detail?: Record<string, unknown> };

const CLAIM_ROUTE = "agent-gateway-credential";
const AUDIENCE = /^[A-Za-z0-9:/._-]{1,200}$/;

export async function issueAgentCredential(caller: GatewayCaller, id: string, raw: unknown, now = new Date()): Promise<AgentCredentialResult> {
  if (typeof id !== "string" || id.length === 0 || id.length > 64) return { ok: false, status: 404, error: "not_found" };
  const body = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  if (body.audience !== undefined && (typeof body.audience !== "string" || !AUDIENCE.test(body.audience))) return { ok: false, status: 422, error: "invalid_audience" };
  const audience = (body.audience as string | undefined) ?? DEFAULT_AUDIENCE;

  const row = await prisma.agentGatewayRequest.findFirst({ where: { id, organizationId: caller.organizationId, apiKeyId: caller.apiKeyId } }).catch(() => undefined);
  if (row === undefined) return { ok: false, status: 503, error: "gateway_unavailable" };
  if (!row) return { ok: false, status: 404, error: "not_found" };
  const eligible = agentCredentialEligibility(row, now);
  if (!eligible.ok) return { ok: false, status: 409, error: eligible.error };

  // The approval must still let the agent proceed now: a freeze that started after it blocks the key too.
  const view = await getGatewayRequest(caller, id).catch(() => undefined);
  if (view === undefined) return { ok: false, status: 503, error: "gateway_unavailable" };
  if (!view?.mayProceed) return { ok: false, status: 409, error: view?.reason ?? "not_found" };

  const environment = await prisma.environment.findFirst({ where: { id: row.environmentId!, organizationId: caller.organizationId }, select: { id: true, slug: true, tier: true, tags: true, changeWindowRuleJson: true } }).catch(() => undefined);
  if (environment === undefined) return { ok: false, status: 503, error: "environments_unavailable" };
  if (!environment) return { ok: false, status: 404, error: "environment_not_found" };

  const audit = (outcome: "ok" | "rejected", summary: string, detail: Record<string, unknown>) =>
    appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: caller.organizationId, kind: outcome === "ok" ? "deploy_credentials.issued" : "deploy_credentials.refused", subjectKind: "agent_gateway_request", subjectId: row.id, outcome, summary, actorUserId: row.decidedByUserId, detailJson: { environment: environment.slug, agentName: row.agentName, actionKind: row.actionKind, ...detail } });
  const refuse = async (error: string, detail: Record<string, unknown> = {}): Promise<AgentCredentialResult> => {
    await audit("rejected", `Refused an agent credential for ${row.agentName} ${row.actionKind} on ${environment.slug}: ${error}`, { error, ...detail });
    return { ok: false, status: 409, error, detail };
  };

  const archived = await archivedTenantOf(caller.organizationId, environment.tags).catch(() => undefined);
  if (archived === undefined) return { ok: false, status: 503, error: "tenants_unavailable" };
  if (archived) return refuse("tenant_archived", { tenant: archived });
  const windowGate = changeWindowGate(environment.changeWindowRuleJson, now);
  if (!windowGate.ok) return refuse(windowGate.error, windowGate as unknown as Record<string, unknown>);
  if (environment.tier === "prod") {
    const budget = await readErrorBudget(caller.organizationId, environment, now);
    if (budget === undefined) return { ok: false, status: 503, error: "slo_storage_unavailable" };
    if (budget && budget.policy.gate && budget.evaluation.verdict === "exhausted") return refuse("error_budget_exhausted", { services: budget.evaluation.exhausted });
  }

  const claims = buildClaims({ organizationId: caller.organizationId, environmentSlug: environment.slug, tier: String(environment.tier), governed: false, audience, actorUserId: row.decidedByUserId!, agent: { requestId: row.id, actionKind: row.actionKind }, now, jti: randomUUID() });
  const token = await signDeployToken(claims).catch(() => undefined);
  if (token === undefined) return { ok: false, status: 503, error: "credential_issuer_unavailable" };
  if (token === null) return { ok: false, status: 503, error: "credential_issuer_not_configured" };

  // One token per approved request. The unique key makes this hold under concurrent calls.
  const claimed = await prisma.idempotencyRecord.create({
    data: { organizationId: caller.organizationId, idempotencyKey: `agent-credential:${row.id}`, routePath: CLAIM_ROUTE, requestBodyHash: createHash("sha256").update(row.actionDigest).digest("hex"), status: "completed", responseStatus: 200, expiresAt: row.expiresAt },
  }).then(() => "claimed" as const).catch((e: unknown) => ((e as { code?: string })?.code === "P2002" ? "taken" as const : "error" as const));
  if (claimed === "taken") return refuse("already_issued");
  if (claimed === "error") return { ok: false, status: 503, error: "gateway_unavailable" };

  const expiresAt = new Date(claims.exp * 1000).toISOString();
  await audit("ok", `Issued an agent credential to ${row.agentName} for ${row.actionKind} on ${environment.slug} (${claims.sub})`, { subject: claims.sub, audience: claims.aud, jti: claims.jti, expiresAt });
  return { ok: true, data: { token, expiresAt, subject: claims.sub, audience: claims.aud, issuer: claims.iss, environment: environment.slug } };
}
