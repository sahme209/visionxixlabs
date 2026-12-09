import { componentDailyBars } from "@/lib/status/statusHistory";
import { loadStatusHistory } from "@/lib/status/statusHistory.server";
import { conditionalResponse } from "@/lib/status/conditionalGet";
import { uptimeBadgeDays, uptimeBadgeFor, uptimeBadgeSvg } from "@/lib/status/statusBadge";

export const dynamic = "force-dynamic";

const text = (body: string, status: number) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

/**
 * Embeddable uptime badge: the share of hours checked and operational over 7, 30 or 90 days
 * (?days=, default 30), overall or for one component (?component=<id>). The same number /status
 * shows. If history can't be read the badge says "no data" rather than failing or guessing.
 */
export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const days = uptimeBadgeDays(params.get("days"));
  if (days === null) return text("days must be 7, 30 or 90.", 400);
  const component = params.get("component");
  const now = new Date();
  let history: Awaited<ReturnType<typeof loadStatusHistory>> = null;
  try {
    history = await loadStatusHistory(now);
  } catch { /* the badge says "no data" */ }
  const bars = !history ? null : component ? componentDailyBars(history.samples, history.incidents, component, now) : history.bars;
  const badge = uptimeBadgeFor(bars, component, days, now);
  if (!badge) return text("Unknown status component. See /status for the list.", 404);
  return conditionalResponse(request, uptimeBadgeSvg(badge), { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=300, s-maxage=300" }, { prefix: "uptime" });
}
