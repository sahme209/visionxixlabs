import { NextResponse } from "next/server";
import { SITE_URL } from "@/lib/seo";
import { statuspageOpenApi } from "@/lib/status/statuspageOpenApi";

export const dynamic = "force-static";

/** OpenAPI 3.1 description of the Statuspage v2 endpoints. Static, so Next sends its own ETag. */
export function GET() {
  return NextResponse.json(statuspageOpenApi(SITE_URL), {
    headers: { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" },
  });
}

/** Answers the browser preflight for a cross-origin conditional read (If-None-Match). */
export { statusPreflight as OPTIONS } from "@/lib/status/statusPreflight";
