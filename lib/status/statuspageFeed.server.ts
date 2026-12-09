import { NextResponse } from "next/server";
import { etagMatches, statuspageEtag } from "./statuspageEtag";
import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { buildPublicStatus } from "./publicStatusBuilder";
import { STATUSPAGE_SERVICE_DESC_LINK } from "./statuspageOpenApi";
import {
  STATUSPAGE_LIST_LIMIT,
  STATUSPAGE_SUMMARY_PATH,
  statuspageEndpoints,
  statuspageUnavailable,
  type StatusIncidentInput,
  type StatuspageUnread,
  type StatusMaintenanceInput,
  type StatuspagePath,
} from "./statuspageFormat";

const INCIDENT_SELECT = {
  id: true, title: true, impact: true, status: true, components: true, startedAt: true, resolvedAt: true, updatedAt: true,
  updates: { orderBy: { createdAt: "desc" as const }, select: { id: true, status: true, body: true, createdAt: true } },
};
const MAINTENANCE_SELECT = {
  id: true, title: true, body: true, status: true, components: true, scheduledFor: true, scheduledUntil: true,
  startedAt: true, completedAt: true, createdAt: true, updatedAt: true,
};

/**
 * Loads every Statuspage-format endpoint from the same report, incidents and maintenance /status
 * shows. Open incidents and live or upcoming maintenance are loaded on their own as well as in the
 * recent lists, so an old incident that is still open can never fall off the summary.
 */
export async function loadStatuspageEndpoints() {
  const report = await buildPublicStatus();
  let incidents: StatusIncidentInput[] = [];
  let maintenances: StatusMaintenanceInput[] = [];
  const unread: StatuspageUnread = {};
  try {
    const [open, recent] = await Promise.all([
      prisma.statusIncident.findMany({ where: { resolvedAt: null }, orderBy: { startedAt: "desc" }, take: 25, select: INCIDENT_SELECT }),
      prisma.statusIncident.findMany({ orderBy: { startedAt: "desc" }, take: STATUSPAGE_LIST_LIMIT, select: INCIDENT_SELECT }),
    ]);
    incidents = [...open, ...recent];
  } catch {
    // The component report still stands on its own, but an unread list is never an empty one.
    unread.incidents = true;
  }
  try {
    const [live, recent] = await Promise.all([
      prisma.statusMaintenance.findMany({ where: { status: { in: ["scheduled", "in_progress"] } }, orderBy: { scheduledFor: "asc" }, take: 10, select: MAINTENANCE_SELECT }),
      prisma.statusMaintenance.findMany({ where: { status: { not: "cancelled" } }, orderBy: { scheduledFor: "desc" }, take: STATUSPAGE_LIST_LIMIT, select: MAINTENANCE_SELECT }),
    ]);
    maintenances = [...live, ...recent];
  } catch {
    unread.maintenances = true;
  }
  return { endpoints: statuspageEndpoints({ report, incidents, maintenances, siteUrl: SITE_URL, unread }), unread };
}

export const STATUSPAGE_HEADERS = {
  "cache-control": "public, max-age=60",
  "access-control-allow-origin": "*",
  link: STATUSPAGE_SERVICE_DESC_LINK,
} as const;

const UNAVAILABLE_DETAIL = {
  incidents: "The incident list could not be read just now, so V19 won't answer with a list that may be missing an open incident. summary.json still reports the component checks. Try again in a minute.",
  maintenances: "The maintenance list could not be read just now, so V19 won't answer with a list that may be missing a window. summary.json still reports the component checks. Try again in a minute.",
} as const;

/**
 * RFC 9457 problem details for a list endpoint whose list could not be read. Never cached and
 * never a 304: there is no answer to compare a tag against.
 */
export function unavailableProblem(path: StatuspagePath, missing: "incidents" | "maintenances") {
  const body = {
    type: `${SITE_URL}/docs/status-notifications#feeds`,
    title: missing === "incidents" ? "Incidents could not be read" : "Maintenance could not be read",
    status: 503,
    detail: UNAVAILABLE_DETAIL[missing],
    instance: path,
  };
  return new NextResponse(JSON.stringify(body), {
    status: 503,
    headers: {
      "content-type": "application/problem+json",
      "cache-control": "no-store",
      "retry-after": "60",
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "link, retry-after",
      link: STATUSPAGE_SERVICE_DESC_LINK,
    },
  });
}

/**
 * A route handler serving one Statuspage endpoint. Each answer carries an ETag of its exact
 * bytes (leaving out only the time of the check); a poller that sends it back in If-None-Match
 * gets 304 with no body while nothing else changed. The tag is computed from the freshly built
 * feed on every request, so a 304 is never stale.
 */
export function statuspageRoute(path: StatuspagePath) {
  return async function GET(request: Request) {
    const { endpoints, unread } = await loadStatuspageEndpoints();
    const missing = statuspageUnavailable(path, unread);
    if (missing) return unavailableProblem(path, missing);
    const body = JSON.stringify(endpoints[path]);
    const etag = statuspageEtag(body, endpoints[STATUSPAGE_SUMMARY_PATH].page.updated_at);
    const headers = { ...STATUSPAGE_HEADERS, etag, "access-control-expose-headers": "etag, link" };
    if (etagMatches(request.headers.get("if-none-match") ?? null, etag)) {
      return new NextResponse(null, { status: 304, headers });
    }
    return new NextResponse(body, { status: 200, headers: { ...headers, "content-type": "application/json" } });
  };
}
