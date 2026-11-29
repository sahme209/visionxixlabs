/** POST /api/desktop/enterprise/[id]/admins { email } — the enterprise owner adds an admin who belongs to a linked workspace. */
import type { NextRequest } from "next/server";
import { addAdmin } from "@/lib/enterprise/enterpriseService";
import { enterpriseDb, enterpriseSession, respond, unauthorized } from "@/lib/enterprise/enterpriseRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const s = await enterpriseSession(request, "POST /api/desktop/enterprise/[id]/admins");
  if (!s) return unauthorized();
  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  return respond(await addAdmin(enterpriseDb(), { userId: s.userId, organizationId: s.organizationId, enterpriseId: (await params).id, email: body?.email }));
}
