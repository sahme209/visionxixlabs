import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { buildPublicStatus } from "./publicStatusBuilder";
import {
  STATUSPAGE_LIST_LIMIT,
  statuspageEndpoints,
  type StatusIncidentInput,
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
  try {
    const [open, recent] = await Promise.all([
      prisma.statusIncident.findMany({ where: { resolvedAt: null }, orderBy: { startedAt: "desc" }, take: 25, select: INCIDENT_SELECT }),
      prisma.statusIncident.findMany({ orderBy: { startedAt: "desc" }, take: STATUSPAGE_LIST_LIMIT, select: INCIDENT_SELECT }),
    ]);
    incidents = [...open, ...recent];
  } catch { /* the component report still stands on its own */ }
  try {
    const [live, recent] = await Promise.all([
      prisma.statusMaintenance.findMany({ where: { status: { in: ["scheduled", "in_progress"] } }, orderBy: { scheduledFor: "asc" }, take: 10, select: MAINTENANCE_SELECT }),
      prisma.statusMaintenance.findMany({ where: { status: { not: "cancelled" } }, orderBy: { scheduledFor: "desc" }, take: STATUSPAGE_LIST_LIMIT, select: MAINTENANCE_SELECT }),
    ]);
    maintenances = [...live, ...recent];
  } catch { /* as above */ }
  return statuspageEndpoints({ report, incidents, maintenances, siteUrl: SITE_URL });
}

export const STATUSPAGE_HEADERS = {
  "cache-control": "public, max-age=60",
  "access-control-allow-origin": "*",
} as const;

/** A route handler serving one Statuspage endpoint. */
export function statuspageRoute(path: StatuspagePath) {
  return async function GET() {
    return NextResponse.json((await loadStatuspageEndpoints())[path], { headers: STATUSPAGE_HEADERS });
  };
}
