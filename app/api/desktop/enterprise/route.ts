/**
 * GET  /api/desktop/enterprise            — enterprises you administer or your workspace belongs to
 * GET  /api/desktop/enterprise?id=…       — read-only overview across its workspaces (enterprise admins)
 * POST /api/desktop/enterprise { name }   — the current workspace's owner creates one
 */
import type { NextRequest } from "next/server";
import { createEnterprise, enterpriseOverview, myEnterprises } from "@/lib/enterprise/enterpriseService";
import { conflictOr, enterpriseDb, enterpriseSession, overviewReaders, respond, unauthorized } from "@/lib/enterprise/enterpriseRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const s = await enterpriseSession(request, "GET /api/desktop/enterprise");
  if (!s) return unauthorized();
  const id = request.nextUrl.searchParams.get("id");
  if (id) return respond(await enterpriseOverview(enterpriseDb(), overviewReaders, { userId: s.userId, enterpriseId: id }));
  return respond({ ok: true, data: { enterprises: await myEnterprises(enterpriseDb(), s) } });
}

export async function POST(request: NextRequest) {
  const s = await enterpriseSession(request, "POST /api/desktop/enterprise");
  if (!s) return unauthorized();
  const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
  try { return respond(await createEnterprise(enterpriseDb(), { userId: s.userId, organizationId: s.organizationId, workspaceRole: s.role, name: body?.name })); }
  catch (e) { return conflictOr(e); }
}
