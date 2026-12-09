import { statuspageRoute } from "@/lib/status/statuspageFeed.server";
import { STATUSPAGE_MAINTENANCES_PATH } from "@/lib/status/statuspageFormat";

export const dynamic = "force-dynamic";

/** Statuspage v2 format: The 50 most recent maintenance windows, completed ones included. */
export const GET = statuspageRoute(STATUSPAGE_MAINTENANCES_PATH);

/** Answers the browser preflight for a cross-origin conditional read (If-None-Match). */
export { statusPreflight as OPTIONS } from "@/lib/status/statusPreflight";
