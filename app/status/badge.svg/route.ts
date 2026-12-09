import { buildPublicStatus, type PublicStatusReport } from "@/lib/status/publicStatusBuilder";
import { conditionalResponse } from "@/lib/status/conditionalGet";
import { badgeFor, statusBadgeSvg } from "@/lib/status/statusBadge";

export const dynamic = "force-dynamic";

/**
 * Embeddable SVG status badge: overall, or one component with ?component=<id>. Shows "unknown"
 * rather than an error image if the check fails; an unknown component id is a 404.
 */
export async function GET(request: Request): Promise<Response> {
  const component = new URL(request.url).searchParams.get("component");
  let report: PublicStatusReport | null = null;
  try {
    report = await buildPublicStatus();
  } catch { /* the badge stays "unknown" */ }
  const badge = badgeFor(report, component);
  if (!badge) return new Response("Unknown status component. See /status for the list.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return conditionalResponse(request, statusBadgeSvg(badge.verdict, badge.label), { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=60" }, { prefix: "badge" });
}
