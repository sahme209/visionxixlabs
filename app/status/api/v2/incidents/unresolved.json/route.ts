import { statuspageRoute } from "@/lib/status/statuspageFeed.server";
import { STATUSPAGE_UNRESOLVED_PATH } from "@/lib/status/statuspageFormat";

export const dynamic = "force-dynamic";

/** Statuspage v2 format: Incidents that are still open, with every update. */
export const GET = statuspageRoute(STATUSPAGE_UNRESOLVED_PATH);

/** Answers the browser preflight for a cross-origin conditional read (If-None-Match). */
export { statusPreflight as OPTIONS } from "@/lib/status/statusPreflight";
