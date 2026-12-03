import { personDisplayName } from "@/lib/identity/personDisplayName";
import { deriveWorkspaceIdFromEmail } from "@/lib/auth/workspaceId";
import type { NextRequest } from "next/server";
import { readWorkspaceNamesChecked, workspaceDisplayLabel } from "@/lib/workspace/workspaceNames";
import { NextResponse } from "next/server";
import { apiSuccess } from "@/lib/api/dtoMappers";
import { readDesktopCommercialAccess } from "@/lib/desktop/desktopCommercialAccess";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { clientIp } from "@/lib/http/clientIp";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const principal = await resolveRequestDesktopSession(request, {
    requiredScope: "release_gate:read",
    route: "/api/desktop/access",
    requireActiveAccess: false,
    // Pairing identity and workspace standing are deliberately separate.
    // This is the status endpoint the desktop calls right after a browser
    // approval to decide which screen to show — it must succeed for any
    // structurally valid, non-expired, non-revoked session so the real
    // workspace state (no membership yet, no entitlement, active) can be
    // reported as data in `access` below, not collapsed into a generic
    // "invalid or expired" auth failure. A user whose personal-workspace
    // membership bootstrap hasn't completed (see lib/auth.ts — that
    // bootstrap is intentionally best-effort and never blocks sign-in)
    // would otherwise see their perfectly valid, just-approved pairing
    // rejected as if the token itself were bad. Every operational route
    // still defaults to requiring membership — only this read-only status
    // check opts out.
    requireWorkspaceMembership: false,
  });
  if (!principal) {
    return NextResponse.json(
      { ok: false, error: { userMessage: await recoveryKeyRefusal(request) ?? "Your saved desktop sign-in is invalid or has expired." } },
      { status: 401 },
    );
  }

  const access = await readDesktopCommercialAccess(principal.organizationId);
  const user = principal.credentialKind === "desktop_session"
    ? await prisma.user.findUnique({
        where: { id: principal.userId },
        select: { email: true, name: true },
      }).catch(() => null)
    : null;
  const workspaceNames = await readWorkspaceNamesChecked([String(principal.organizationId)]);
  return NextResponse.json(apiSuccess({
    identity: {
      kind: principal.credentialKind,
      organizationId: principal.organizationId,
      ...(principal.credentialKind === "desktop_session" ? { userId: principal.userId } : {}),
      email: user?.email ?? undefined,
      displayName: personDisplayName(user?.name, user?.email),
      role: principal.role ?? undefined,
      capabilities: principal.capabilities,
      // The same label the pairing page and cockpit show: the name, else "Personal workspace" or a short fallback.
      workspaceName: workspaceDisplayLabel(String(principal.organizationId), workspaceNames.names, user?.email ? String(deriveWorkspaceIdFromEmail(user.email)) : undefined),
      // Lets the app ask once whether this workspace is for a company or personal use. Only claimed
      // when the name lookup itself worked, so a store outage never shows the question again.
      ...(workspaceNames.ok ? { workspaceNamed: workspaceNames.names.has(String(principal.organizationId)) } : {}),
    },
    access,
  }));
}

/** For an administrator API key (recovery sign-in), say why it was refused instead of "invalid or expired". */
async function recoveryKeyRefusal(request: NextRequest): Promise<string | null> {
  const header = request.headers.get("authorization") ?? "";
  if (!/^Bearer\s+vxlk_/i.test(header)) return null;
  const auth = await authenticateApiKey({ authorizationHeader: header, sourceIp: clientIp(request) ?? null, requiredScope: "release_gate:read", correlationId: `desktop_access_${Date.now().toString(36)}`, route: "/api/desktop/access" }).catch(() => null);
  if (!auth || auth.ok) return null;
  switch (auth.reason) {
    case "missing_scope": return "This key can't be used to sign in: it needs the release_gate:read permission. Create a key with release_gate:read and pipeline:read (and governance:read for approvals) in the cockpit under API keys.";
    case "token_expired": return "This key has expired. Create a new one in the cockpit under API keys.";
    case "token_revoked": return "This key was revoked. Create a new one in the cockpit under API keys.";
    case "ip_not_allowed": return "This key only works from its allowed network addresses, and this device isn't on one.";
    case "unknown_token": return "This key isn't recognised by this V19 service. Check you copied the whole key and are signing in to the right service.";
    default: return null;
  }
}
