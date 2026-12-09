import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { conditionalResponse } from "@/lib/status/conditionalGet";
import { feedLastModified, incidentFeed } from "@/lib/status/statusHistory";

export const dynamic = "force-dynamic";

/** Atom feed of status incidents for feed readers and chat feed integrations. */
export async function GET(request: Request) {
  let incidents: Parameters<typeof incidentFeed>[1] = [];
  try {
    incidents = await prisma.statusIncident.findMany({ orderBy: { startedAt: "desc" }, take: 50, select: { id: true, title: true, impact: true, status: true, startedAt: true, updatedAt: true, updates: { orderBy: { createdAt: "asc" }, select: { status: true, body: true, createdAt: true } } } });
  } catch { /* an empty feed is better than an error page for readers */ }
  const now = new Date();
  // An empty feed says "updated" as of now; leave that out of the tag so readers still get 304s.
  // Every change to a listed incident moves its time forward and nothing is ever deleted, so the
  // newest change is a true Last-Modified for readers that send If-Modified-Since. An empty feed has none.
  return conditionalResponse(request, incidentFeed(SITE_URL, incidents, now), { "content-type": "application/atom+xml; charset=utf-8", "cache-control": "public, max-age=60", "access-control-allow-origin": "*" }, { prefix: "feed", ignore: now.toISOString(), lastModified: feedLastModified(incidents) });
}

/** Answers the browser preflight for a cross-origin conditional read (If-None-Match). */
export { statusPreflight as OPTIONS } from "@/lib/status/statusPreflight";
