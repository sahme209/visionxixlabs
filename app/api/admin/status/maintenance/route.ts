import { after, NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { newMaintenanceSchema } from "@/lib/status/maintenance";
import { announceMaintenance, notifyMaintenance } from "@/lib/status/maintenance.server";
import { statusAdmin } from "@/lib/status/statusAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const admin = await statusAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const maintenance = await prisma.statusMaintenance.findMany({ orderBy: { scheduledFor: "desc" }, take: 50, select: { id: true, title: true, body: true, components: true, status: true, scheduledFor: true, scheduledUntil: true, startedAt: true, completedAt: true } });
  return NextResponse.json({ ok: true, data: { maintenance } }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Announces a maintenance window on /status; it then starts, completes and emails subscribers on its own. */
export async function POST(req: NextRequest) {
  const admin = await statusAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const parsed = newMaintenanceSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_maintenance" }, { status: 400 });
  const result = await announceMaintenance(parsed.data, admin.userId);
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
  after(() => notifyMaintenance(result.id, "scheduled").catch(() => undefined));
  return NextResponse.json({ ok: true, data: { id: result.id } }, { status: 201 });
}
