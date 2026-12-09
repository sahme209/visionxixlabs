import { statuspageRoute } from "@/lib/status/statuspageFeed.server";
import { STATUSPAGE_STATUS_PATH } from "@/lib/status/statuspageFormat";

export const dynamic = "force-dynamic";

/** Statuspage v2 format: Just the page and the overall status indicator. */
export const GET = statuspageRoute(STATUSPAGE_STATUS_PATH);

/** Answers the browser preflight for a cross-origin conditional read (If-None-Match). */
export { statusPreflight as OPTIONS } from "@/lib/status/statusPreflight";
