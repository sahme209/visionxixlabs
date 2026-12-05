import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { buildPublicStatus } from "./publicStatusBuilder";
import { statuspageSummary, type StatusIncidentInput, type StatusMaintenanceInput } from "./statuspageFormat";

/** Builds the Statuspage-format summary from the same report, incidents and maintenance /status shows. */
export async function loadStatuspageSummary() {
  const report = await buildPublicStatus();
  let incidents: StatusIncidentInput[] = [];
  let maintenances: StatusMaintenanceInput[] = [];
  try {
    incidents = await prisma.statusIncident.findMany({
      where: { resolvedAt: null },
      orderBy: { startedAt: "desc" },
      take: 25,
      select: { id: true, title: true, impact: true, status: true, components: true, startedAt: true, resolvedAt: true, updatedAt: true, updates: { orderBy: { createdAt: "desc" }, select: { id: true, status: true, body: true, createdAt: true } } },
    });
  } catch { /* the component report still stands on its own */ }
  try {
    maintenances = await prisma.statusMaintenance.findMany({
      where: { status: { in: ["scheduled", "in_progress"] } },
      orderBy: { scheduledFor: "asc" },
      take: 10,
      select: { id: true, title: true, body: true, status: true, components: true, scheduledFor: true, scheduledUntil: true, startedAt: true },
    });
  } catch { /* as above */ }
  return statuspageSummary({ report, incidents, maintenances, siteUrl: SITE_URL });
}

export const STATUSPAGE_HEADERS = {
  "cache-control": "public, max-age=60",
  "access-control-allow-origin": "*",
} as const;
