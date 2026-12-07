import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isRegulatorFramework } from "@/lib/compliance/regulatorPack";
import { readRegulatorPackWithReport } from "@/lib/compliance/regulatorPackRead";
import { auditorRoomPreview, samplePopulation, validateAuditorRoomInput } from "@/lib/compliance/auditorRoom";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/**
 * GET ?framework&from&to: a free look, before paying, at what an auditor would find in a room for
 * that framework and period: how many changes they can sample and the first rows of the room's own
 * sample. Owners and admins only (the same people who can open a room). Nothing is created or
 * charged, and no auditor view is recorded.
 */
export async function GET(req: NextRequest) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401, headers: noStore });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403, headers: noStore });
  const q = req.nextUrl.searchParams;
  const input = validateAuditorRoomInput({ framework: q.get("framework"), from: q.get("from"), to: q.get("to"), auditorLabel: "Preview" }, isRegulatorFramework, new Date());
  if (!input.ok) return NextResponse.json({ ok: false, error: input.error }, { status: 400, headers: noStore });
  try {
    const { pack, report } = await readRegulatorPackWithReport(String(c.organizationId), input.value.framework, input.value.periodFrom, input.value.periodTo);
    const preview = auditorRoomPreview(samplePopulation(report, pack), "preview");
    return NextResponse.json({ ok: true, ...preview }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "evidence_unavailable" }, { status: 503, headers: noStore });
  }
}
