import { statuspageRoute } from "@/lib/status/statuspageFeed.server";
import { STATUSPAGE_UPCOMING_PATH } from "@/lib/status/statuspageFormat";

export const dynamic = "force-dynamic";

/** Statuspage v2 format: Maintenance that is scheduled and has not started. */
export const GET = statuspageRoute(STATUSPAGE_UPCOMING_PATH);

/** Answers the browser preflight for a cross-origin conditional read (If-None-Match). */
export { statusPreflight as OPTIONS } from "@/lib/status/statusPreflight";
