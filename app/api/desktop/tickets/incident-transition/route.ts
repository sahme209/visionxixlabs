import {NextResponse, type NextRequest} from "next/server";
import {readBoundedRequestJson} from "@/lib/api/readBoundedRequestJson";
import {captureCurrentDesktopSessionFreshness} from "@/lib/desktop/currentSessionFreshness";
import {resolveRequestDesktopSession} from "@/lib/desktop/resolveRequestDesktopSession";
import {IncidentActionRefusal, transitionIncident} from "@/lib/releaseops/incidentActionStore";
import {canChangeIncidentStatus, incidentTransitionRequest} from "@/lib/tauri/incidentTransitionContract";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const policy = {
  route: "/api/desktop/tickets/incident-transition", requiredScope: "pipeline:read",
  requiredCapability: "workspace:read", requireWorkspaceMembership: true, allowApiKey: false, recordHeartbeat: false,
} as const;

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {status, headers: {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}});
}

async function operator(request: NextRequest) {
  const actor = await resolveRequestDesktopSession(request, policy);
  if (actor?.credentialKind === "desktop_session" && actor.capabilities.includes("workspace:read") && canChangeIncidentStatus(actor.role)) return actor;
}

class Refusal extends Error {
  constructor(readonly status: number, code: string) { super(code); }
}

export async function POST(request: NextRequest) {
  if (request.nextUrl.search) return reply({ok:false,error:"invalid_incident_transition"},400);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
  try {
    const actor = await operator(request);
    if (!actor) throw new Refusal(403,"incident_transition_permission_required");
    const parsed = incidentTransitionRequest.safeParse(await readBoundedRequestJson(request,signal,4096).catch(() => null));
    if (!parsed.success) throw new Refusal(400,"invalid_incident_transition");
    const command = parsed.data;
    const {organizationId, userId} = actor;
    const receipt = await transitionIncident({organizationId, userId}, command,
      tx => captureCurrentDesktopSessionFreshness(tx, {organizationId, actorUserId: userId, sessionId: actor.id}, signal));
    const current = await operator(request);
    if (current?.id !== actor.id || current.userId !== userId || current.organizationId !== organizationId) {
      throw new Refusal(403,"incident_transition_permission_required");
    }
    return reply({ok:true,data:receipt});
  } catch (error) {
    return error instanceof Refusal || error instanceof IncidentActionRefusal ? reply({ok:false,error:error.message},error.status)
      : reply({ok:false,error:"incident_transition_unavailable"},503);
  }
}
