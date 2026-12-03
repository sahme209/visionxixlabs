import {NextResponse, type NextRequest} from "next/server";
import {prisma} from "@/lib/db";
import {readBoundedRequestJson} from "@/lib/api/readBoundedRequestJson";
import {captureCurrentDesktopSessionFreshness} from "@/lib/desktop/currentSessionFreshness";
import {resolveRequestDesktopSession, type DesktopRequestPrincipal} from "@/lib/desktop/resolveRequestDesktopSession";
import {canReportDeploymentIncident} from "@/lib/tauri/incidentReportContract";
import {incidentUpdateEvidence, incidentUpdateLimit, incidentUpdateList, incidentUpdateReceipt, incidentUpdateRequest} from "@/lib/tauri/incidentUpdateContract";
import {addIncidentUpdate, IncidentActionRefusal, readAttachableEvidence} from "@/lib/releaseops/incidentActionStore";
import {ticketLinkId} from "@/lib/tauri/ticketDirectoryContract";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const policy = {
  route: "/api/desktop/tickets/incident-updates", requiredScope: "pipeline:read",
  requiredCapability: "workspace:read", requireWorkspaceMembership: true, allowApiKey: false, recordHeartbeat: false,
} as const;

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});
}

async function reader(request: NextRequest) {
  const actor = await resolveRequestDesktopSession(request, policy);
  if (actor?.credentialKind === "desktop_session" && actor.capabilities.includes("workspace:read")) return actor;
}

function sameActor(current: DesktopRequestPrincipal | undefined, actor: DesktopRequestPrincipal) {
  return current?.id === actor.id && current.userId === actor.userId && current.organizationId === actor.organizationId;
}

function noteView(row: {id: string; body: string; createdAt: Date; authorUserId: string; evidenceJson?: unknown},
  actor: DesktopRequestPrincipal, includeEvidence: boolean) {
  const evidence = includeEvidence ? incidentUpdateEvidence.safeParse(row.evidenceJson) : undefined;
  return {
    id: row.id, body: row.body, recordedAt: row.createdAt.toISOString(), authoredByYou: row.authorUserId === actor.userId,
    ...(evidence?.success && {evidence: evidence.data}),
  };
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const incidentId = query.get("incidentId");
  const releaseId = query.get("releaseId");
  const includeEvidence = query.get("includeEvidence") === "1";
  if (query.size !== (includeEvidence ? 3 : 2) || !ticketLinkId.safeParse(incidentId).success || !ticketLinkId.safeParse(releaseId).success || !incidentId || !releaseId) {
    return reply({ok: false, error: "invalid_incident_update"}, 400);
  }
  try {
    const actor = await reader(request);
    if (!actor) return reply({ok: false, error: "incident_update_permission_required"}, 403);
    const scope = {organizationId: actor.organizationId, incidentId, releaseId};
    const findIncident = () => prisma.deploymentIncident.findFirst({
      where: {id: incidentId, organizationId: scope.organizationId, releaseId}, select: {id: true},
    });
    if (!await findIncident()) return reply({ok: false, error: "incident_update_source_unavailable"}, 404);
    const [rows, candidate] = await Promise.all([prisma.deploymentIncidentUpdate.findMany({
      where: scope, orderBy: [{createdAt: "desc"}, {id: "desc"}], take: incidentUpdateLimit + 1,
      select: {id: true, body: true, createdAt: true, authorUserId: true, ...(includeEvidence && {evidenceJson: true})},
    }), includeEvidence && canReportDeploymentIncident(actor.role)
      ? readAttachableEvidence(scope.organizationId, releaseId).catch(() => null) : null]);
    const [current, incident] = await Promise.all([reader(request), findIncident()]);
    if (!current || !sameActor(current, actor)) return reply({ok: false, error: "incident_update_permission_required"}, 403);
    if (!incident) return reply({ok: false, error: "incident_update_source_unavailable"}, 404);
    const canWrite = canReportDeploymentIncident(current.role);
    const data = incidentUpdateList.parse({
      workspaceId: scope.organizationId, actorId: actor.userId, incidentId, releaseId,
      canWrite, ...(includeEvidence && {attachableEvidence: canWrite ? candidate : null}), limited: rows.length > incidentUpdateLimit,
      notes: rows.slice(0, incidentUpdateLimit).map(row => noteView(row, actor, includeEvidence)),
    });
    return reply({ok: true, data});
  } catch {
    return reply({ok: false, error: "incident_updates_unavailable"}, 503);
  }
}

export async function POST(request: NextRequest) {
  if (request.nextUrl.search) return reply({ok: false, error: "invalid_incident_update"}, 400);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
  try {
    const actor = await reader(request);
    if (!actor || !canReportDeploymentIncident(actor.role)) return reply({ok: false, error: "incident_update_permission_required"}, 403);
    const parsed = incidentUpdateRequest.safeParse(await readBoundedRequestJson(request, signal, 8192).catch(() => null));
    if (!parsed.success) return reply({ok: false, error: "invalid_incident_update"}, 400);
    const {incidentId, releaseId, attemptId, evidence} = parsed.data;
    const {organizationId, userId} = actor;
    const {row, inserted} = await addIncidentUpdate({organizationId, userId}, parsed.data,
      tx => captureCurrentDesktopSessionFreshness(tx, {organizationId, actorUserId: userId, sessionId: actor.id}, signal));
    if (!sameActor(await reader(request), actor)) return reply({ok: false, error: "incident_update_permission_required"}, 403);
    const data = incidentUpdateReceipt.parse({
      workspaceId: organizationId, actorId: userId, incidentId, releaseId, attemptId, note: noteView(row, actor, !!evidence),
    });
    return reply({ok: true, data}, inserted ? 201 : 200);
  } catch (error) {
    if (error instanceof IncidentActionRefusal) return reply({ok: false, error: error.message}, error.status);
    return reply({ok: false, error: "incident_updates_unavailable"}, 503);
  }
}
