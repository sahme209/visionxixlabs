/**
 * POST /api/hosting/vitals   Speed Insights intake for the /v19/speed.js script (sent with navigator.sendBeacon as
 * text/plain, so no preflight). Kept only when the page's own address belongs to the app named in the beacon.
 * Always answers 204 with no body: a page can't learn anything about the app from it.
 */
import { parseBeacon, MAX_BEACON_BYTES } from "@/lib/hosting/hostingVitals";
import { pageHost, recordVitals } from "@/lib/hosting/hostingVitalsStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const done = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  try {
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > MAX_BEACON_BYTES) return done();
    const text = (await request.text()).slice(0, MAX_BEACON_BYTES + 1);
    const beacon = parseBeacon(text);
    if (beacon) await recordVitals(beacon, pageHost(request.headers.get("origin"), request.headers.get("referer")));
  } catch { /* best-effort: a lost measurement is fine */ }
  return done();
}
