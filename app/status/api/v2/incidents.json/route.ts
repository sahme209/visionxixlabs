import { statuspageRoute } from "@/lib/status/statuspageFeed.server";
import { STATUSPAGE_INCIDENTS_PATH } from "@/lib/status/statuspageFormat";

export const dynamic = "force-dynamic";

/** Statuspage v2 format: The 50 most recent incidents, resolved ones included. */
export const GET = statuspageRoute(STATUSPAGE_INCIDENTS_PATH);

/** Answers the browser preflight for a cross-origin conditional read (If-None-Match). */
export { statusPreflight as OPTIONS } from "@/lib/status/statusPreflight";
