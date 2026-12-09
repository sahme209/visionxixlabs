import { conditionalResponse } from "@/lib/status/conditionalGet";
import { buildPublicStatus } from "@/lib/status/publicStatusBuilder";
import { componentDailyBars } from "@/lib/status/statusHistory";
import { loadStatusHistory } from "@/lib/status/statusHistory.server";
import { uptimeHistoryCsv } from "@/lib/status/uptimeHistoryCsv";

export const dynamic = "force-dynamic";

/**
 * The 90-day uptime history shown on /status, overall and per component, as a CSV download.
 * A script that fetches it again gets a 304 while the file would be byte-identical (ETag of the
 * exact body; today's row moves every hour, so the tag does too). No Last-Modified: the window
 * drops its oldest day at midnight UTC without any newer change time.
 */
export async function GET(request: Request) {
  const now = new Date();
  const [report, history] = await Promise.all([buildPublicStatus(), loadStatusHistory(now)]);
  if (!history) {
    return new Response("Uptime history is not available right now. Please try again shortly.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "retry-after": "60" } });
  }
  const scopes = [
    { label: "Overall", bars: history.bars },
    ...report.components.filter((c) => !c.informational).map((c) => ({ label: c.label, bars: componentDailyBars(history.samples, history.incidents, c.id, now) })),
  ];
  return conditionalResponse(request, uptimeHistoryCsv(scopes, now), {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="v19-uptime-history-${now.toISOString().slice(0, 10)}.csv"`,
    "cache-control": "public, max-age=300",
  }, { prefix: "history-csv" });
}
