/**
 * The built-in secrets store, read by a running deployment.
 *
 * GET /api/v1/deployments/{id}/secrets — the values of the V19 secrets this deployment's variables point
 *     at (`secret://v19/<name>`), keyed by secret name: { secrets: { name: value } }. The environment's own
 *     secret wins over a workspace-wide one. Only while the deployment is reserved, queued or running, and
 *     for at most 6 hours after dispatch. Each read is written to the audit log (names only, never values).
 *
 * Auth: Bearer API key that holds `secrets:read` by name; no wildcard implies it. Workflows dispatched by
 * V19 receive the deployment id as the `v19_execution` input.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { resolveDeploymentVariables, snapshotVariables, type ConfigSnapshotRepo } from "@/lib/releaseops/deploymentConfigSnapshot";
import { SECRETS_READ_SCOPE, pickSecrets, secretContext, secretReadAllowed, v19SecretRefs } from "@/lib/releaseops/releaseSecrets";
import { decryptSecretValue } from "@/lib/security/customerKeyServer";
import { recordSecretUses } from "@/lib/secrets/secretsStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "secrets:read", "GET /api/v1/deployments/{id}/secrets");
  if (auth instanceof NextResponse) return auth;
  // A wildcard key ("*") passes the generic check; secrets need the scope by name.
  if (!(auth.scopes as readonly string[]).includes(SECRETS_READ_SCOPE)) return json({ ok: false, error: "insufficient_scope", requiredScope: SECRETS_READ_SCOPE }, 403);
  const { id } = await ctx.params;
  if (!ID.test(id)) return json({ ok: false, error: "deployment_execution_not_found" }, 404);
  const organizationId = auth.organizationId;
  try {
    const execution = await prisma.deploymentExecution.findFirst({ where: { id, organizationId }, select: { id: true, environmentId: true, status: true, createdAt: true, configSnapshot: true } });
    if (!execution) return json({ ok: false, error: "deployment_execution_not_found" }, 404);
    const refused = secretReadAllowed(execution, new Date());
    if (refused) return json({ ok: false, error: refused }, 409);
    // The variables this deployment was dispatched with; the environment's current ones when none were recorded.
    const variables = snapshotVariables(execution.configSnapshot) ?? await resolveDeploymentVariables(prisma as unknown as ConfigSnapshotRepo, { organizationId, environmentId: execution.environmentId });
    const names = [...new Set(Object.values(v19SecretRefs(variables)))];
    const rows = names.length ? await prisma.releaseSecret.findMany({ where: { organizationId, name: { in: names }, environmentId: { in: ["", execution.environmentId] } }, select: { id: true, name: true, environmentId: true, ciphertext: true, version: true, fingerprint: true } }) : [];
    const chosen = pickSecrets(rows, execution.environmentId);
    const missing = names.filter((n) => !chosen.has(n));
    const secrets: Record<string, string> = {};
    for (const [name, row] of chosen) secrets[name] = await decryptSecretValue(organizationId, row.ciphertext, secretContext(organizationId, name, row.environmentId));
    // V19 Secrets: which version this deployment received, so the release shows the secrets it ran with.
    await recordSecretUses(organizationId, chosen.values(), { kind: "deployment", key: `deploy:${execution.environmentId}`, id: execution.id, label: `Deployment ${execution.id}` }).catch(() => 0);
    if (chosen.size) await prisma.releaseSecret.updateMany({ where: { organizationId, id: { in: [...chosen.values()].map((r) => r.id) } }, data: { lastReadAt: new Date() } }).catch(() => undefined);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId, kind: "release.secrets_read", subjectKind: "environment", subjectId: execution.environmentId, outcome: "ok", actorUserId: null,
      summary: `Deployment ${execution.id} read ${chosen.size} V19 secret${chosen.size === 1 ? "" : "s"} with API key ${auth.apiKeyId}${chosen.size ? `: ${[...chosen.values()].map((r) => `${r.name} v${r.version}`).join(", ")}` : ""}${missing.length ? `. Not found: ${missing.join(", ")}` : ""}`,
      detailJson: { deploymentExecutionId: execution.id, apiKeyId: auth.apiKeyId, names: [...chosen.keys()], versions: [...chosen.values()].map((r) => r.version), missing },
    }).catch(() => undefined);
    return json({ ok: true, data: { id: execution.id, secrets, missing } });
  } catch {
    return json({ ok: false, error: "secrets_unavailable" }, 503);
  }
}
