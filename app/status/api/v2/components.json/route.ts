import { statuspageRoute } from "@/lib/status/statuspageFeed.server";
import { STATUSPAGE_COMPONENTS_PATH } from "@/lib/status/statuspageFormat";

export const dynamic = "force-dynamic";

/** Statuspage v2 format: Each availability component and its status. */
export const GET = statuspageRoute(STATUSPAGE_COMPONENTS_PATH);
