/**
 * POST /api/hosting/events   Custom event intake for `v19.track()` in the /v19/speed.js script (sent with
 * navigator.sendBeacon as text/plain, so no preflight). Kept only when the page's own address belongs to the app
 * named in the beacon. Always answers 204 with no body: a page can't learn anything about the app from it.
 */
import { MAX_EVENT_BYTES, parseEventBeacon } from "@/lib/hosting/hostingEvents";
import { recordEvent } from "@/lib/hosting/hostingEventsStore";
import { pageHost } from "@/lib/hosting/hostingVitalsStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const done = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  try {
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > MAX_EVENT_BYTES) return done();
    const text = (await request.text()).slice(0, MAX_EVENT_BYTES + 1);
    const beacon = parseEventBeacon(text);
    if (beacon) await recordEvent(beacon, pageHost(request.headers.get("origin"), request.headers.get("referer")));
  } catch { /* best-effort: a lost event is fine */ }
  return done();
}
