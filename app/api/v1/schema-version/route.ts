/**
 * GET /api/v1/schema-version
 *
 * The latest database migration this V19 installation has applied, so a release pipeline can refuse
 * to ship code whose migrations haven't been applied yet. Auth: Bearer API key with checks:report.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { clientIp } from "@/lib/http/clientIp";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({
    authorizationHeader: req.headers.get("authorization"),
    sourceIp: clientIp(req) ?? null,
    requiredScope: "checks:report",
    correlationId: `v1_schema_version_${Date.now().toString(36)}`,
    route: "GET /api/v1/schema-version",
  });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason }, { status: auth.httpStatus, headers: noStore });
  try {
    const rows = await prisma.$queryRaw<Array<{ migration_name: string }>>`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name DESC LIMIT 1`;
    return NextResponse.json({ ok: true, latestMigration: rows[0]?.migration_name ?? null }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "schema_version_unavailable" }, { status: 503, headers: noStore });
  }
}
