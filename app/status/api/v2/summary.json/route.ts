import { statuspageRoute } from "@/lib/status/statuspageFeed.server";
import { STATUSPAGE_SUMMARY_PATH } from "@/lib/status/statuspageFormat";

export const dynamic = "force-dynamic";

/** Statuspage v2 format: The page, overall status, components, open incidents and live or upcoming maintenance. */
export const GET = statuspageRoute(STATUSPAGE_SUMMARY_PATH);

/** Answers the browser preflight for a cross-origin conditional read (If-None-Match). */
export { statusPreflight as OPTIONS } from "@/lib/status/statusPreflight";
