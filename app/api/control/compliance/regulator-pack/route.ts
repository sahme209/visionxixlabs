import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { parseRange } from "@/lib/compliance/changeReport";
import { isRegulatorFramework, regulatorPackCsv } from "@/lib/compliance/regulatorPack";
import { readRegulatorPack } from "@/lib/compliance/regulatorPackRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };

/** GET ?framework=dora|sox|soc2|pci|iso27001|hipaa|hitrust|nist80053&from=&to=&format=csv|json — regulator evidence pack for workspace members. */
export async function GET(req: NextRequest) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const framework = req.nextUrl.searchParams.get("framework");
  if (!isRegulatorFramework(framework)) return NextResponse.json({ ok: false, error: "invalid_framework" }, { status: 400, headers: noStore });
  const range = parseRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"), new Date());
  if (!range) return NextResponse.json({ ok: false, error: "invalid_range", message: "Use from and to as YYYY-MM-DD, at most 366 days apart." }, { status: 400, headers: noStore });
  let pack;
  try { pack = await readRegulatorPack(String(c.organizationId), framework, range.from, range.to); } catch { return NextResponse.json({ ok: false, error: "evidence_unavailable" }, { status: 503, headers: noStore }); }
  try {
    await auditRecord({ organizationId: String(c.organizationId) as OrganizationId, actorUserId: String(c.userId) as UserId, action: "audit.export", outcome: "success", entityRef: "regulator_pack", correlationId: randomUUID() as CorrelationId, detail: { framework, from: pack.from, to: pack.to, digest: pack.digest } });
  } catch { /* best-effort */ }
  const name = `v19-${framework}-evidence-${pack.from.slice(0, 10)}-to-${pack.to.slice(0, 10)}`;
  if (req.nextUrl.searchParams.get("format") === "csv") return new NextResponse(regulatorPackCsv(pack), { headers: { ...noStore, "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}.csv"`, "x-v19-pack-digest": pack.digest } });
  return new NextResponse(JSON.stringify(pack, null, 2), { headers: { ...noStore, "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="${name}.json"`, "x-v19-pack-digest": pack.digest } });
}
