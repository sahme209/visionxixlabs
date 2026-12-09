/**
 * GET /api/desktop/in-v19?repositoryId=   Which V19 services one connected repository uses (Hosting, Runner,
 *                                         Watch, Secrets, open change tickets) and the free first step for each
 *                                         one it doesn't. For the desktop Repositories inspector. Read-only;
 *                                         a fact that can't be read comes back as "unknown", never as off.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readInV19 } from "@/lib/services/inV19Server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/in-v19", allowApiKey: false });
  if (!session) return fail("desktop_session_required", 401);
  const repositoryId = request.nextUrl.searchParams.get("repositoryId") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(repositoryId)) return fail("repository_id_invalid", 400);
  const organizationId = String(session.organizationId);
  try {
    const repo = await prisma.repository.findFirst({ where: { id: repositoryId, organizationId }, select: { id: true, remoteOwner: true, remoteName: true } });
    if (!repo) return fail("repository_not_found", 404);
    const [strip] = await readInV19(organizationId, [{ id: repo.id, fullName: `${repo.remoteOwner}/${repo.remoteName}` }]);
    return NextResponse.json({ ok: true, data: { strip } }, { headers: noStore });
  } catch {
    return fail("in_v19_unavailable", 503);
  }
}
