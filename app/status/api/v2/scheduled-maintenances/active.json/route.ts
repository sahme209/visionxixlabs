import { statuspageRoute } from "@/lib/status/statuspageFeed.server";
import { STATUSPAGE_ACTIVE_PATH } from "@/lib/status/statuspageFormat";

export const dynamic = "force-dynamic";

/** Statuspage v2 format: Maintenance that is running now. */
export const GET = statuspageRoute(STATUSPAGE_ACTIVE_PATH);
