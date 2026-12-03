import {withUnenrolledConfigurationMutation} from '@/lib/desktop/configurationMutationRefusal';
/**
 * GET  /api/desktop/identity-providers
 * POST /api/desktop/identity-providers
 * Body (POST): { protocol, issuerOrEntityId, metadataDocument, managedDomains, roleMapping, requireMfaClaim }
 *
 * Config management — see docs/ENTERPRISE_IDENTITY_DESIGN.md. A created
 * provider starts "pending" and signs no one in until its client or metadata
 * is set, its domains are verified, a test sign-in passes and an admin
 * activates it. Admin/owner-only — tenant-wide security configuration.
 */

import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import {
  buildIdentityProviderListResponse,
  buildIdentityProviderCreateResponse,
  type IdentityProviderRepo,
} from "@/lib/identity/identityProviderResponder";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import type { RoleMappingRule } from "@/lib/identity/enterpriseIdentityContract";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "GET /api/desktop/identity-providers",
    allowApiKey: false,
  });
  if (!session) {
    return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  }
  const r = await buildIdentityProviderListResponse(prisma as unknown as IdentityProviderRepo, String(session.organizationId));
  return NextResponse.json(r.body, { status: r.status });
}

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "POST /api/desktop/identity-providers",
    allowApiKey: false,
    requireWorkspaceAdmin: true,
  });
  if (!session) {
    return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    protocol?: unknown; issuerOrEntityId?: unknown; metadataDocument?: unknown;
    managedDomains?: unknown; roleMapping?: unknown; requireMfaClaim?: unknown;
  } | null;
  const protocol = typeof body?.protocol === "string" ? body.protocol : null;
  const issuerOrEntityId = typeof body?.issuerOrEntityId === "string" ? body.issuerOrEntityId : null;
  const metadataDocument = typeof body?.metadataDocument === "string" ? body.metadataDocument : null;
  const managedDomains = Array.isArray(body?.managedDomains) ? body.managedDomains.filter((d): d is string => typeof d === "string") : null;
  const roleMapping = Array.isArray(body?.roleMapping) ? (body.roleMapping as RoleMappingRule[]) : null;
  const requireMfaClaim = typeof body?.requireMfaClaim === "boolean" ? body.requireMfaClaim : true;
  if (!protocol || !issuerOrEntityId || !metadataDocument || !managedDomains || !roleMapping) {
    return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  }

  let r:Awaited<ReturnType<typeof buildIdentityProviderCreateResponse>>;
  try{
    r=await withUnenrolledConfigurationMutation(prisma,{organizationId:String(session.organizationId),userId:String(session.userId),sessionId:String(session.id)},request.signal,async()=>{
      const current=await resolveRequestDesktopSession(request,{requiredScope:'pipeline:read',allowApiKey:false,requireWorkspaceAdmin: true,recordHeartbeat:false,route:'configuration mutation current authority'});
      if(!current||current.credentialKind!=='desktop_session'||current.id!==session.id||current.userId!==session.userId||current.organizationId!==session.organizationId)throw Error('configuration_identity_changed');
    },tx=>buildIdentityProviderCreateResponse(tx as unknown as IdentityProviderRepo, {
    organizationId: String(session.organizationId),
    actorUserId: String(session.userId),
    protocol, issuerOrEntityId, metadataDocument, managedDomains, roleMapping, requireMfaClaim,
  }));
  }catch{return NextResponse.json({ok:false,error:'governance_configuration_mutation_unavailable'},{status:409})}

  if (r.body.ok) {
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId: String(session.organizationId),
        kind: "identity.sso_configured",
        subjectKind: "identity_provider",
        subjectId: r.body.data.id,
        summary: `Configured ${protocol} identity provider (${issuerOrEntityId}) from desktop — pending, not yet active`,
        actorUserId: String(session.userId),
      });
    } catch { /* best-effort */ }
  }
  return NextResponse.json(r.body, { status: r.status });
}
