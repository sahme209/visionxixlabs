import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { readBoundedRequestJson } from "@/lib/api/readBoundedRequestJson";
import { browserReleaseScope } from "@/lib/releaseops/browserReleaseScope";
import { assignmentCandidates, incidentOwners } from "@/lib/releaseops/incidentAssignments";
import { addIncidentUpdate, assignIncident, IncidentActionRefusal, readAttachableEvidence, transitionIncident, type CaptureFreshness } from "@/lib/releaseops/incidentActionStore";
import { incidentAssignmentRequest } from "@/lib/tauri/incidentAssignmentContract";
import { canReportDeploymentIncident } from "@/lib/tauri/incidentReportContract";
import { canChangeIncidentStatus, incidentTransitionRequest } from "@/lib/tauri/incidentTransitionContract";
import { incidentUpdateEvidence, incidentUpdateLimit, incidentUpdateRequest } from "@/lib/tauri/incidentUpdateContract";
import { ticketLinkId } from "@/lib/tauri/ticketDirectoryContract";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const candidateLimit = 100;
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

type Scope = { organizationId: string; userId: string };
async function browserScope(): Promise<Scope | null> {
  const scope = browserReleaseScope(await currentContext());
  return scope && { organizationId: String(scope.organizationId), userId: String(scope.userId) };
}
const same = (a: Scope | null, b: Scope) => a?.organizationId === b.organizationId && a.userId === b.userId;

/** Inside the action's transaction, the browser session must still be the same person in the same workspace. */
const browserFreshness = (actor: Scope): CaptureFreshness => async () => {
  if (!same(await browserScope(), actor)) throw Error("session_changed");
  return () => undefined;
};

async function memberRole({ organizationId, userId }: Scope) {
  const membership = await prisma.orgMembership.findFirst({ where: { organizationId, userId, acceptedAt: { not: null } }, select: { role: true } });
  return membership?.role ? String(membership.role) : null;
}

/**
 * GET — web cockpit incident detail: status and revision, current owner, who can own it, investigation notes and
 * the release evidence snapshot a note can attach. The same records the desktop app's Tickets view shows.
 */
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const input = ticketLinkId.safeParse(query.get("incidentId"));
  if (query.size !== 1 || !input.success) return reply({ ok: false, error: "invalid_incident" }, 400);
  const incidentId = input.data;
  try {
    const actor = await browserScope();
    if (!actor) return reply({ ok: false, error: "auth_required" }, 401);
    const { organizationId, userId } = actor;
    const role = await memberRole(actor);
    if (!role) return reply({ ok: false, error: "incident_permission_required" }, 403);
    const incident = await prisma.deploymentIncident.findFirst({
      where: { id: incidentId, organizationId },
      select: { id: true, releaseId: true, title: true, status: true, updatedAt: true },
    });
    if (!incident) return reply({ ok: false, error: "incident_unavailable" }, 404);
    const canChangeStatus = canChangeIncidentStatus(role);
    const canAddUpdate = canReportDeploymentIncident(role);
    const [assignment, owners, candidates, notes, evidence] = await Promise.all([
      prisma.deploymentIncidentAssignment.findUnique({ where: { incidentId } }),
      incidentOwners(organizationId, [incidentId]),
      canChangeStatus ? assignmentCandidates(organizationId, undefined, candidateLimit + 1) : Promise.resolve([]),
      prisma.deploymentIncidentUpdate.findMany({
        where: { organizationId, incidentId, releaseId: incident.releaseId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: incidentUpdateLimit + 1, select: { id: true, body: true, createdAt: true, authorUserId: true, evidenceJson: true },
      }),
      canAddUpdate ? readAttachableEvidence(organizationId, incident.releaseId).catch(() => null) : Promise.resolve(null),
    ]);
    if (assignment && assignment.organizationId !== organizationId) return reply({ ok: false, error: "incident_unavailable" }, 409);
    if (!same(await browserScope(), actor)) return reply({ ok: false, error: "workspace_changed" }, 403);
    return reply({ ok: true, data: {
      workspaceId: organizationId, actorId: userId, incidentId, releaseId: incident.releaseId, title: incident.title,
      status: incident.status, incidentRevision: incident.updatedAt.toISOString(),
      assignmentRevision: assignment?.updatedAt.toISOString() ?? null, owner: owners.get(incidentId) ?? { state: "unassigned" },
      canChangeStatus, canAddUpdate,
      candidates: candidates.slice(0, candidateLimit), candidatesLimited: candidates.length > candidateLimit,
      attachableEvidence: evidence,
      notes: notes.slice(0, incidentUpdateLimit).map((row) => {
        const attached = incidentUpdateEvidence.safeParse(row.evidenceJson);
        return { id: row.id, body: row.body, recordedAt: row.createdAt.toISOString(), authoredByYou: row.authorUserId === userId, ...(attached.success && { evidence: attached.data }) };
      }),
      notesLimited: notes.length > incidentUpdateLimit,
    } });
  } catch {
    return reply({ ok: false, error: "incident_unavailable" }, 503);
  }
}

const actionBody = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status"), command: incidentTransitionRequest }).strict(),
  z.object({ type: z.literal("assign"), command: incidentAssignmentRequest }).strict(),
  z.object({ type: z.literal("update"), command: incidentUpdateRequest }).strict(),
]);

/**
 * POST — change an incident's status, assign its owner or add an investigation update from the web cockpit.
 * Uses the same transactions, role rules, idempotent attempts and audit events as the desktop app.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return reply({ ok: false, error: "invalid_request_origin" }, 403);
  if (request.nextUrl.search) return reply({ ok: false, error: "invalid_incident_action" }, 400);
  try {
    const actor = await browserScope();
    if (!actor) return reply({ ok: false, error: "auth_required" }, 401);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
    const parsed = actionBody.safeParse(await readBoundedRequestJson(request, signal, 8192).catch(() => null));
    if (!parsed.success) return reply({ ok: false, error: "invalid_incident_action" }, 400);
    const capture = browserFreshness(actor);
    const body = parsed.data;
    const data = body.type === "status" ? await transitionIncident(actor, body.command, capture)
      : body.type === "assign" ? await assignIncident(actor, body.command, capture, "in the web cockpit")
      : (await addIncidentUpdate(actor, body.command, capture, "Investigation update added in the web cockpit")).row.id;
    if (!same(await browserScope(), actor)) return reply({ ok: false, error: "workspace_changed" }, 403);
    return reply({ ok: true, data: typeof data === "string" ? { updateId: data } : data });
  } catch (error) {
    if (error instanceof IncidentActionRefusal) return reply({ ok: false, error: error.message }, error.status);
    return reply({ ok: false, error: "incident_action_unavailable" }, 503);
  }
}
