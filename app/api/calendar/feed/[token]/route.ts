/**
 * GET /api/calendar/feed/<link> — one person's deploy calendar subscription (iCalendar). The secret link
 * is the only credential; it stops working when revoked, when its owner leaves the workspace, or when an
 * owner or admin turns subscriptions off. Every refusal is the same 404, so a link can't be probed.
 */
import { SITE_URL } from "@/lib/seo";
import { buildCalendarFeed } from "@/lib/deployCalendar/calendarFeed";
import { feedForToken } from "@/lib/deployCalendar/calendarStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await context.params;
  const raw = token.replace(/\.ics$/i, "");
  const now = new Date();
  const feed = await feedForToken(raw, now).catch(() => null);
  if (!feed) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
  return new Response(buildCalendarFeed({ siteUrl: SITE_URL, workspaceName: feed.workspaceName, detail: feed.detail, environments: feed.environments, slots: feed.slots, freezes: feed.freezes, now }), {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": 'inline; filename="v19-deploys.ics"',
      "cache-control": "private, max-age=300",
      "x-robots-tag": "noindex",
      "referrer-policy": "no-referrer",
    },
  });
}
