import {createHash} from "node:crypto";
import {prisma} from "@/lib/db";
import {planTransition} from "@/lib/releaseops/deploymentIncidentLifecycle";
import {incidentEvidenceReference} from "@/lib/releaseops/incidentEvidencePack";
import {incidentAssignmentReceipt, matchesAssignment, type IncidentAssignmentReceipt, type IncidentAssignmentRequest} from "@/lib/tauri/incidentAssignmentContract";
import {canReportDeploymentIncident} from "@/lib/tauri/incidentReportContract";
import {canChangeIncidentStatus, incidentTransitionReceipt, matchesIncidentTransition, type IncidentTransitionReceipt, type IncidentTransitionRequest} from "@/lib/tauri/incidentTransitionContract";
import {incidentUpdateEvidence, type IncidentUpdateRequest} from "@/lib/tauri/incidentUpdateContract";

/**
 * Incident actions shared by the desktop app and the web cockpit: change status, assign an owner and add an
 * investigation update. Each runs in one transaction that locks the caller's membership and the incident,
 * replays the same attempt idempotently and records one audit event. The caller supplies `capture`, which
 * proves its own session is still current inside the transaction (a desktop session or a browser session).
 */
export class IncidentActionRefusal extends Error {
  constructor(readonly status: number, code: string) { super(code); }
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
export type IncidentActor = {organizationId: string; userId: string};
/** Returns a check that throws once the session is no longer current. */
export type CaptureFreshness = (tx: Tx) => Promise<() => void>;

export async function transitionIncident(actor: IncidentActor, command: IncidentTransitionRequest, capture: CaptureFreshness): Promise<IncidentTransitionReceipt> {
  const {incidentId, releaseId, attemptId, action, previousStatus, expectedRevision} = command;
  const {organizationId, userId} = actor;
  if (command.workspaceId !== organizationId || command.actorId !== userId) throw new IncidentActionRefusal(403, "incident_transition_permission_required");
  const auditId = "itx_" + createHash("sha256").update(JSON.stringify([organizationId, userId, incidentId, attemptId])).digest("hex");
  return prisma.$transaction(async tx => {
    const [membership] = await tx.$queryRaw<Array<{role: string; acceptedAt: Date | null}>>`
      SELECT "role"::text AS "role", "acceptedAt" FROM "OrgMembership"
      WHERE "organizationId" = ${organizationId} AND "userId" = ${userId} FOR SHARE`;
    if (!membership?.acceptedAt || !canChangeIncidentStatus(membership.role)) throw new IncidentActionRefusal(403, "incident_transition_permission_required");
    const fresh = await capture(tx).catch(() => { throw new IncidentActionRefusal(403, "incident_transition_permission_required"); });
    const [incident] = await tx.$queryRaw<Array<{status: string; updatedAt: Date}>>`
      SELECT "status", "updatedAt" FROM "DeploymentIncident"
      WHERE "id" = ${incidentId} AND "organizationId" = ${organizationId} AND "releaseId" = ${releaseId} FOR UPDATE`;
    if (!incident) throw new IncidentActionRefusal(404, "incident_transition_source_unavailable");
    fresh();
    const existing = await tx.auditEvent.findFirst({where: {
      id: auditId, organizationId, subjectKind: "release", subjectId: incidentId, actorUserId: userId, correlationId: attemptId, outcome: "ok",
    }});
    if (existing) {
      const saved = incidentTransitionReceipt.safeParse(existing.detailJson);
      if (!saved.success || !matchesIncidentTransition(saved.data, command) || existing.kind !== `deployment_incident.${action}`) {
        throw new IncidentActionRefusal(409, "incident_transition_attempt_conflict");
      }
      fresh();
      return saved.data;
    }
    if (incident.status !== previousStatus || incident.updatedAt.toISOString() !== expectedRevision) throw new IncidentActionRefusal(409, "incident_transition_changed");
    const [release] = await tx.$queryRaw<Array<{id: string}>>`
      SELECT "id" FROM "Release" WHERE "id" = ${releaseId} AND "organizationId" = ${organizationId} FOR SHARE`;
    if (!release) throw new IncidentActionRefusal(404, "incident_transition_source_unavailable");
    const now = new Date();
    const revision = new Date(Math.max(now.getTime(), incident.updatedAt.getTime() + 1));
    const plan = planTransition(previousStatus, action, {actorUserId: userId, now});
    if (!plan.ok) throw new IncidentActionRefusal(422, "incident_transition_illegal");
    const data = incidentTransitionReceipt.parse({...command, status: plan.next, revision: revision.toISOString()});
    fresh();
    const changed = await tx.deploymentIncident.updateMany({
      where: {id: incidentId, organizationId, releaseId, status: previousStatus, updatedAt: incident.updatedAt},
      data: {...plan.fields, status: plan.next, updatedAt: revision},
    });
    if (changed.count !== 1) throw new IncidentActionRefusal(409, "incident_transition_changed");
    await tx.auditEvent.create({data: {
      id: auditId, organizationId, actorUserId: userId, kind: `deployment_incident.${action}`, subjectKind: "release", subjectId: incidentId,
      correlationId: attemptId, summary: `Incident ${previousStatus} → ${plan.next}`, detailJson: data,
    }});
    fresh();
    return data;
  });
}

export async function assignIncident(actor: IncidentActor, command: IncidentAssignmentRequest, capture: CaptureFreshness, summarySuffix = "in Studio"): Promise<IncidentAssignmentReceipt> {
  const {organizationId, userId} = actor;
  if (command.workspaceId !== organizationId || command.actorId !== userId) throw new IncidentActionRefusal(403, "incident_assignment_permission_required");
  const {incidentId, releaseId, attemptId, ownerUserId} = command;
  const auditId = "iax_" + createHash("sha256").update(JSON.stringify([organizationId, userId, incidentId, attemptId])).digest("hex");
  const audit = {id: auditId, organizationId, kind: "deployment_incident.owner_changed", subjectKind: "release", subjectId: incidentId, actorUserId: userId, correlationId: attemptId, outcome: "ok"};
  return prisma.$transaction(async tx => {
    const members = await tx.$queryRaw<Array<{userId: string; role: string; acceptedAt: Date | null}>>`
      SELECT "userId","role"::text AS "role","acceptedAt" FROM "OrgMembership" WHERE "organizationId" = ${organizationId}
      AND ("userId" = ${userId} OR "userId" = ${ownerUserId}) ORDER BY "userId" FOR SHARE`;
    const eligible = (id: string) => members.some(member => member.userId === id && member.acceptedAt && canChangeIncidentStatus(member.role));
    if (!eligible(userId)) throw new IncidentActionRefusal(403, "incident_assignment_permission_required");
    const fresh = await capture(tx).catch(() => { throw new IncidentActionRefusal(403, "incident_assignment_permission_required"); });
    const [incident] = await tx.$queryRaw<Array<{updatedAt: Date}>>`
      SELECT "updatedAt" FROM "DeploymentIncident" WHERE "id" = ${incidentId} AND "organizationId" = ${organizationId}
      AND "releaseId" = ${releaseId} FOR UPDATE`;
    if (!incident) throw new IncidentActionRefusal(404, "incident_assignment_source_unavailable");
    fresh();
    const saved = await tx.auditEvent.findFirst({where: audit, select: {detailJson: true}});
    if (saved) {
      const receipt = incidentAssignmentReceipt.safeParse(saved.detailJson);
      if (!receipt.success || !matchesAssignment(receipt.data, command)) throw new IncidentActionRefusal(409, "incident_assignment_attempt_conflict");
      fresh();
      return receipt.data;
    }
    if (incident.updatedAt.toISOString() !== command.incidentRevision) throw new IncidentActionRefusal(409, "incident_assignment_changed");
    if (ownerUserId && !eligible(ownerUserId)) throw new IncidentActionRefusal(409, "incident_assignment_owner_unavailable");
    const [release] = await tx.$queryRaw<Array<{id: string}>>`
      SELECT "id" FROM "Release" WHERE "id" = ${releaseId} AND "organizationId" = ${organizationId} FOR SHARE`;
    if (!release) throw new IncidentActionRefusal(404, "incident_assignment_source_unavailable");
    const previous = await tx.deploymentIncidentAssignment.findUnique({where: {incidentId}});
    if ((previous && previous.organizationId !== organizationId) || (previous?.updatedAt.toISOString() ?? null) !== command.expectedAssignmentRevision) {
      throw new IncidentActionRefusal(409, "incident_assignment_changed");
    }
    const revision = new Date(Math.max(Date.now(), (previous?.updatedAt.getTime() ?? 0) + 1));
    const receipt = incidentAssignmentReceipt.parse({...command, assignmentRevision: revision.toISOString()});
    fresh();
    await tx.deploymentIncidentAssignment.upsert({
      where: {incidentId}, create: {incidentId, organizationId, ownerUserId, updatedAt: revision}, update: {ownerUserId, updatedAt: revision},
    });
    await tx.auditEvent.create({data: {...audit, summary: ownerUserId ? `Incident owner assigned ${summarySuffix}` : `Incident owner cleared ${summarySuffix}`, detailJson: receipt}});
    fresh();
    return receipt;
  });
}

export type IncidentUpdateRow = {id: string; body: string; createdAt: Date; authorUserId: string; evidenceJson?: unknown};

export async function addIncidentUpdate(actor: IncidentActor, command: IncidentUpdateRequest, capture: CaptureFreshness, summary = "Investigation update added in Studio"): Promise<{row: IncidentUpdateRow; inserted: boolean}> {
  const {incidentId, releaseId, attemptId, body, evidence} = command;
  const {organizationId, userId} = actor;
  if (command.workspaceId !== organizationId || command.actorId !== userId) throw new IncidentActionRefusal(403, "incident_update_permission_required");
  const id = "inu_" + createHash("sha256").update(JSON.stringify([organizationId, userId, incidentId, attemptId])).digest("hex");
  const scope = {organizationId, incidentId, releaseId};
  return prisma.$transaction(async tx => {
    const [membership] = await tx.$queryRaw<Array<{role: string; acceptedAt: Date | null}>>`
      SELECT "role"::text AS "role", "acceptedAt" FROM "OrgMembership"
      WHERE "organizationId" = ${organizationId} AND "userId" = ${userId} FOR SHARE`;
    if (!membership?.acceptedAt || !canReportDeploymentIncident(membership.role)) throw new IncidentActionRefusal(403, "incident_update_permission_required");
    const fresh = await capture(tx).catch(() => { throw new IncidentActionRefusal(403, "incident_update_permission_required"); });
    const [incident] = await tx.$queryRaw<Array<{id: string}>>`
      SELECT "id" FROM "DeploymentIncident"
      WHERE "id" = ${incidentId} AND "organizationId" = ${organizationId} AND "releaseId" = ${releaseId} FOR SHARE`;
    if (!incident) throw new IncidentActionRefusal(404, "incident_update_source_unavailable");
    fresh();

    const findUpdate = () => tx.deploymentIncidentUpdate.findFirst({where: {id, ...scope, authorUserId: userId}});
    const matchesEvidence = (stored: {commit: string; digest: string}) => stored.commit === evidence?.commit && stored.digest === evidence?.digest;
    function confirmAttempt(row: Awaited<ReturnType<typeof findUpdate>>) {
      const stored = incidentUpdateEvidence.safeParse(row?.evidenceJson);
      if (!row || row.body !== body || (evidence ? !stored.success || !matchesEvidence(stored.data) : row.evidenceJson != null)) {
        throw new IncidentActionRefusal(409, "incident_update_attempt_conflict");
      }
      fresh();
      return row;
    }
    const existing = await findUpdate();
    if (existing) return {row: confirmAttempt(existing), inserted: false};

    let snapshot;
    if (evidence) {
      const [release] = await tx.$queryRaw<Array<Parameters<typeof incidentEvidenceReference>[1]>>`
        SELECT "id", "organizationId", "releaseTag", "commitSha" FROM "Release"
        WHERE "id" = ${releaseId} AND "organizationId" = ${organizationId} FOR SHARE`;
      const [pack] = await tx.$queryRaw<Array<NonNullable<Parameters<typeof incidentEvidenceReference>[0]>>>`
        SELECT "organizationId", "releaseId", "contentHash", "contentJson" FROM "ReleaseEvidencePack"
        WHERE "releaseId" = ${releaseId} AND "organizationId" = ${organizationId} FOR SHARE`;
      snapshot = release ? incidentEvidenceReference(pack ?? null, release) : null;
      if (!snapshot || !matchesEvidence(snapshot)) {
        const replay = await findUpdate();
        if (replay) return {row: confirmAttempt(replay), inserted: false};
        throw new IncidentActionRefusal(409, "incident_update_evidence_changed");
      }
    }

    const {count} = await tx.deploymentIncidentUpdate.createMany({
      data: {id, ...scope, authorUserId: userId, body, createdAt: new Date(), ...(snapshot && {evidenceJson: snapshot})},
      skipDuplicates: true,
    });
    const row = confirmAttempt(await findUpdate());
    if (count) await tx.auditEvent.create({data: {
      organizationId, actorUserId: userId, kind: "deployment_incident.update_added", subjectKind: "release", subjectId: incidentId,
      correlationId: attemptId, summary, detailJson: {updateId: id, releaseId},
    }});
    fresh();
    return {row, inserted: count === 1};
  });
}

const releaseFields = {id: true, organizationId: true, releaseTag: true, commitSha: true} as const;
const packFields = {organizationId: true, releaseId: true, contentHash: true, contentJson: true} as const;

/** The release evidence snapshot an investigation update can attach, or null when the release has none. */
export async function readAttachableEvidence(organizationId: string, releaseId: string) {
  const [release, pack] = await Promise.all([
    prisma.release.findFirst({where: {id: releaseId, organizationId}, select: releaseFields}),
    prisma.releaseEvidencePack.findFirst({where: {releaseId, organizationId}, select: packFields}),
  ]);
  return release ? incidentEvidenceReference(pack, release) : null;
}
