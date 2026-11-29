import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { incidentFeed } from "@/lib/status/statusHistory";

export const dynamic = "force-dynamic";

/** Atom feed of status incidents for feed readers and chat feed integrations. */
export async function GET() {
  let incidents: Parameters<typeof incidentFeed>[1] = [];
  try {
    incidents = await prisma.statusIncident.findMany({ orderBy: { startedAt: "desc" }, take: 50, select: { id: true, title: true, impact: true, status: true, startedAt: true, updatedAt: true, updates: { orderBy: { createdAt: "asc" }, select: { status: true, body: true, createdAt: true } } } });
  } catch { /* an empty feed is better than an error page for readers */ }
  return new Response(incidentFeed(SITE_URL, incidents, new Date()), { headers: { "content-type": "application/atom+xml; charset=utf-8", "cache-control": "public, max-age=60" } });
}
