import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { incidentRegisterCsv, incidentRegisterSince } from "@/lib/status/incidentRegisterCsv";

export const dynamic = "force-dynamic";

/** Every public incident from the last 12 months as a CSV, for a vendor review. */
export async function GET() {
  const now = new Date();
  let incidents;
  try {
    const rows = await prisma.statusIncident.findMany({
      where: { startedAt: { gte: incidentRegisterSince(now) } },
      orderBy: { startedAt: "desc" },
      take: 1000,
      select: { id: true, title: true, impact: true, status: true, components: true, startedAt: true, resolvedAt: true, createdByUserId: true, _count: { select: { updates: true } }, updates: { orderBy: { createdAt: "asc" }, take: 1, select: { createdAt: true } } },
    });
    incidents = rows.map(({ _count, updates, ...i }) => ({ ...i, updateCount: _count.updates, firstUpdateAt: updates[0]?.createdAt ?? null }));
  } catch {
    // Never serve an empty register when the list could not be read: an empty file would read as "no incidents".
    return new Response("The incident list is not available right now. Please try again shortly.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "retry-after": "60" } });
  }
  return new Response(incidentRegisterCsv(incidents, SITE_URL, now), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="v19-incidents-${now.toISOString().slice(0, 10)}.csv"`,
      "cache-control": "public, max-age=300",
    },
  });
}
