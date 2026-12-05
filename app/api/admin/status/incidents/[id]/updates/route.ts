import { after, NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { canUpdate, incidentUpdateSchema } from "@/lib/status/statusHistory";
import { statusAdmin } from "@/lib/status/statusAdmin";
import { notifyStatusSubscribers } from "@/lib/status/subscriptions.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Adds an update to an open incident; status "resolved" closes it. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await statusAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const { id } = await ctx.params;
  const parsed = incidentUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_update" }, { status: 400 });
  const incident = await prisma.statusIncident.findUnique({ where: { id }, select: { status: true } });
  if (!incident) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (!canUpdate(incident.status)) return NextResponse.json({ ok: false, error: "incident_resolved" }, { status: 409 });
  const { status, body } = parsed.data;
  await prisma.$transaction([
    prisma.statusIncidentUpdate.create({ data: { incidentId: id, status, body, createdByUserId: admin.userId } }),
    prisma.statusIncident.update({ where: { id }, data: { status, ...(status === "resolved" ? { resolvedAt: new Date() } : {}) } }),
  ]);
  after(() => notifyStatusSubscribers(id, status === "resolved" ? "resolved" : "updated").catch(() => undefined));
  return NextResponse.json({ ok: true }, { status: 201 });
}
