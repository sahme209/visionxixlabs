import "server-only";
/**
 * V19 Hosting IO boundary: composes lib/hosting/hostingKernel.ts with Prisma.
 * Agent calls are authenticated with the server's own credential (only its hash is stored).
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { announceDeploymentOutcome } from "@/lib/releaseops/deploymentOutcomeEvents";
import { recordFailedDeploymentIncident, type FailedDeploymentIncidentRepo } from "@/lib/releaseops/failedDeploymentIncident";
import { canMove, cleanFacts, configPairs, desiredState, executionOutcome, hashToken, newServerCredential, tokenShapeOk, type RolloutReport, type RolloutRow, type RolloutStatus, type ServerFacts } from "@/lib/hosting/hostingKernel";

export type HostingServerRow = NonNullable<Awaited<ReturnType<typeof prisma.hostingServer.findUnique>>>;

/** The active server whose credential is in the Authorization header, or null. */
export async function authenticateAgent(request: Request): Promise<HostingServerRow | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!tokenShapeOk(token, "server")) return null;
  const server = await prisma.hostingServer.findUnique({ where: { credentialHash: hashToken(token) } }).catch(() => null);
  return server && server.status === "active" ? server : null;
}

/** Trade a one-time enrollment token for the agent's credential. The token works once, within its hour. */
export async function enrollServer(token: string, facts: unknown, now = new Date()): Promise<{ ok: true; serverId: string; credential: string } | { ok: false; error: "enrollment_invalid" | "hosting_unavailable" }> {
  if (!tokenShapeOk(token, "enrollment")) return { ok: false, error: "enrollment_invalid" };
  const credential = newServerCredential();
  try {
    const server = await prisma.hostingServer.findUnique({ where: { enrollmentTokenHash: hashToken(token) } });
    if (!server || server.status !== "pending" || !server.enrollmentExpiresAt || server.enrollmentExpiresAt.getTime() < now.getTime()) return { ok: false, error: "enrollment_invalid" };
    const updated = await prisma.hostingServer.updateMany({
      where: { id: server.id, status: "pending", enrollmentTokenHash: server.enrollmentTokenHash },
      data: { status: "active", enrollmentTokenHash: null, enrollmentExpiresAt: null, credentialHash: hashToken(credential), facts: cleanFacts(facts) as object, lastSeenAt: now },
    });
    if (updated.count !== 1) return { ok: false, error: "enrollment_invalid" };
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: server.organizationId, kind: "hosting.server_enrolled", subjectKind: "hosting_server", subjectId: server.id, summary: `Hosting server ${server.name} connected its agent`, actorUserId: null }).catch(() => undefined);
    return { ok: true, serverId: server.id, credential };
  } catch {
    return { ok: false, error: "hosting_unavailable" };
  }
}

async function finishExecution(organizationId: string, executionId: string, status: RolloutStatus, reason: string | null): Promise<void> {
  const outcome = executionOutcome(status);
  const execution = await prisma.deploymentExecution.findFirst({ where: { id: executionId, organizationId } });
  if (!execution || execution.status === "completed") return;
  const now = new Date();
  const moved = await prisma.deploymentExecution.updateMany({
    where: { id: executionId, organizationId, status: execution.status },
    data: { status: outcome.status, conclusion: outcome.conclusion, lastObservedAt: now, ...(outcome.status === "completed" ? { completedAt: now } : {}) },
  });
  if (moved.count !== 1 || outcome.status !== "completed") return;
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId, kind: "release.deploy_completed", subjectKind: "deployment_execution", subjectId: executionId,
    outcome: outcome.conclusion === "success" ? "ok" : "error",
    summary: status === "healthy" ? "The hosting server started the new version and its health check passed." : status === "superseded" ? "A newer deploy of the same app replaced this one before it started." : `The hosting server could not start the new version${reason ? `: ${reason}` : ""}. The previous version keeps serving.`,
    actorUserId: null,
    detailJson: { repositoryFullName: execution.repositoryFullName, environmentId: execution.environmentId, hosted: true },
  }).catch(() => undefined);
  await announceDeploymentOutcome(execution, outcome.conclusion).catch(() => undefined);
  if (status === "failed") await recordFailedDeploymentIncident(prisma as unknown as FailedDeploymentIncidentRepo, { execution, conclusion: "failure", rollback: "not_started", workflowUrl: null }).catch(() => undefined);
}

const ROLLOUT_SELECT = { id: true, slot: true, image: true, commitSha: true, port: true, healthPath: true, domains: true, config: true, status: true, createdAt: true, executionId: true, organizationId: true } as const;

/** What this server should run, per slot. Older rollouts still waiting behind a newer one are superseded. */
export async function readDesiredState(server: HostingServerRow) {
  const targets = await prisma.hostingTarget.findMany({ where: { serverId: server.id, organizationId: server.organizationId }, select: { slot: true } });
  const slots = targets.map((t) => t.slot);
  const rows = slots.length ? await prisma.hostingRollout.findMany({ where: { serverId: server.id, organizationId: server.organizationId, slot: { in: slots } }, orderBy: { createdAt: "desc" }, take: 500, select: ROLLOUT_SELECT }) : [];
  const state = desiredState(rows as unknown as RolloutRow[]);
  for (const slot of state) {
    for (const id of slot.superseded) {
      const row = rows.find((r) => r.id === id);
      if (!row) continue;
      const moved = await prisma.hostingRollout.updateMany({ where: { id, serverId: server.id, status: row.status }, data: { status: "superseded", finishedAt: new Date(), reason: "A newer deploy of this app replaced it before it started." } }).catch(() => ({ count: 0 }));
      if (moved.count === 1) await finishExecution(server.organizationId, row.executionId, "superseded", null).catch(() => undefined);
    }
  }
  const view = (r: RolloutRow | null) => r ? { rolloutId: r.id, image: r.image, commitSha: r.commitSha, port: r.port, healthPath: r.healthPath, domains: r.domains, config: configPairs(r.config) } : null;
  return state.map((s) => ({ slot: s.slot, current: view(s.current), next: view(s.next) }));
}

/** Record what the agent did. Reports for rollouts of other servers are ignored. */
export async function applyAgentReport(server: HostingServerRow, facts: ServerFacts | null, reports: RolloutReport[]): Promise<{ applied: number }> {
  const now = new Date();
  await prisma.hostingServer.update({ where: { id: server.id }, data: { lastSeenAt: now, ...(facts ? { facts: facts as object } : {}) } }).catch(() => undefined);
  let applied = 0;
  for (const report of reports) {
    const row = await prisma.hostingRollout.findFirst({ where: { id: report.rolloutId, serverId: server.id, organizationId: server.organizationId } }).catch(() => null);
    if (!row || !canMove(row.status as RolloutStatus, report.status)) continue;
    const terminal = report.status === "healthy" || report.status === "failed";
    const moved = await prisma.hostingRollout.updateMany({
      where: { id: row.id, status: row.status },
      data: { status: report.status, ...(report.reason !== undefined ? { reason: report.reason } : {}), ...(report.logTail !== undefined ? { logTail: report.logTail } : {}), ...(row.startedAt ? {} : { startedAt: now }), ...(terminal ? { finishedAt: now } : {}) },
    }).catch(() => ({ count: 0 }));
    if (moved.count !== 1) continue;
    applied += 1;
    await finishExecution(server.organizationId, row.executionId, report.status, report.reason ?? null).catch(() => undefined);
  }
  return { applied };
}

/**
 * Called by a governed deploy or rollback after every gate passed and the execution was reserved:
 * moves the reservation to queued and records the rollout the agent will apply, in one transaction.
 */
export async function startHostedRollout(input: {
  organizationId: string; executionId: string; target: { id: string; serverId: string; environmentId: string; repositoryFullName: string; slot: string; port: number; healthPath: string; domains: string[] };
  image: string; digest: string; commitSha: string; config: Array<[string, string]> | null;
}): Promise<boolean> {
  try {
    return await prisma.$transaction(async (tx) => {
      const moved = await tx.deploymentExecution.updateMany({ where: { id: input.executionId, organizationId: input.organizationId, status: "reserved" }, data: { status: "queued", deployMode: "hosted", artifactDigest: input.digest } });
      if (moved.count !== 1) return false;
      await tx.hostingRollout.create({ data: {
        organizationId: input.organizationId, targetId: input.target.id, serverId: input.target.serverId, environmentId: input.target.environmentId,
        repositoryFullName: input.target.repositoryFullName, slot: input.target.slot, executionId: input.executionId, image: input.image, commitSha: input.commitSha,
        port: input.target.port, healthPath: input.target.healthPath, domains: input.target.domains, ...(input.config ? { config: input.config } : {}),
      } });
      return true;
    });
  } catch {
    return false;
  }
}

/** The hosting target for a repository in an environment, or null. Throws when storage can't be read. */
export async function hostingTargetFor(organizationId: string, environmentId: string, repositoryFullName: string) {
  const row = await prisma.hostingTarget.findUnique({ where: { environmentId_repositoryFullName: { environmentId, repositoryFullName: repositoryFullName.toLowerCase() } } });
  if (!row || row.organizationId !== organizationId) return null;
  const server = await prisma.hostingServer.findUnique({ where: { id: row.serverId }, select: { status: true, organizationId: true } });
  return server && server.organizationId === organizationId ? { ...row, serverStatus: server.status } : null;
}
