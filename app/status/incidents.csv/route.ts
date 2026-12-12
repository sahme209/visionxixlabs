import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { conditionalResponse } from "@/lib/status/conditionalGet";
import { incidentRegisterCsv, incidentRegisterFrom, isIncidentSinceDate } from "@/lib/status/incidentRegisterCsv";

export const dynamic = "force-dynamic";

/**
 * Every public incident from the last 12 months as a CSV, for a vendor review. `?since=YYYY-MM-DD`
 * keeps only incidents that started on or after that day (still never more than 12 months back).
 * A reviewer's script that fetches it again gets a 304 while the file would be byte-identical
 * (ETag of the exact body). No Last-Modified: an incident rolling out of the 12-month window
 * changes the file without any newer time, so If-Modified-Since could serve a stale copy.
 */
export async function GET(request: Request) {
  const now = new Date();
  const since = new URL(request.url).searchParams.get("since");
  if (since !== null && !isIncidentSinceDate(since)) {
    // Refuse rather than quietly return the full list, which would look like a filtered one.
    return new Response("since must be a date written as YYYY-MM-DD, for example ?since=2026-11-01.\n", { status: 400, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  let incidents;
  try {
    const rows = await prisma.statusIncident.findMany({
      where: { startedAt: { gte: incidentRegisterFrom(now, since) } },
      orderBy: { startedAt: "desc" },
      take: 1000,
      select: { id: true, title: true, impact: true, status: true, components: true, startedAt: true, resolvedAt: true, createdByUserId: true, _count: { select: { updates: true } }, updates: { orderBy: { createdAt: "asc" }, take: 1, select: { createdAt: true } } },
    });
    incidents = rows.map(({ _count, updates, ...i }) => ({ ...i, updateCount: _count.updates, firstUpdateAt: updates[0]?.createdAt ?? null }));
  } catch {
    // Never serve an empty register when the list could not be read: an empty file would read as "no incidents".
    return new Response("The incident list is not available right now. Please try again shortly.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "retry-after": "60" } });
  }
  return conditionalResponse(request, incidentRegisterCsv(incidents, SITE_URL, now, since), {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="v19-incidents-${since ? `since-${since}-` : ""}${now.toISOString().slice(0, 10)}.csv"`,
    "cache-control": "public, max-age=300",
  }, { prefix: "incidents-csv" });
}
