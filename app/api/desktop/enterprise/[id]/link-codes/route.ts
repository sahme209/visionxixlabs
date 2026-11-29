/** POST /api/desktop/enterprise/[id]/link-codes — an enterprise admin issues a one-time, 7-day link code (shown once). */
import type { NextRequest } from "next/server";
import { issueLinkCode } from "@/lib/enterprise/enterpriseService";
import { enterpriseDb, enterpriseSession, respond, unauthorized } from "@/lib/enterprise/enterpriseRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const s = await enterpriseSession(request, "POST /api/desktop/enterprise/[id]/link-codes");
  if (!s) return unauthorized();
  return respond(await issueLinkCode(enterpriseDb(), { userId: s.userId, organizationId: s.organizationId, enterpriseId: (await params).id }));
}
