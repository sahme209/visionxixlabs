/** POST /api/desktop/enterprise/redeem { code } — the current workspace's owner links it to an enterprise. */
import type { NextRequest } from "next/server";
import { redeemLinkCode } from "@/lib/enterprise/enterpriseService";
import { conflictOr, enterpriseDb, enterpriseSession, respond, unauthorized } from "@/lib/enterprise/enterpriseRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const s = await enterpriseSession(request, "POST /api/desktop/enterprise/redeem");
  if (!s) return unauthorized();
  const body = (await request.json().catch(() => null)) as { code?: unknown } | null;
  try { return respond(await redeemLinkCode(enterpriseDb(), { userId: s.userId, organizationId: s.organizationId, workspaceRole: s.role, code: body?.code })); }
  catch (e) { return conflictOr(e); }
}
