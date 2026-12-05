import { after, NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { newIncidentSchema } from "@/lib/status/statusHistory";
import { statusAdmin } from "@/lib/status/statusAdmin";
import { notifyStatusSubscribers } from "@/lib/status/subscriptions.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const admin = await statusAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const incidents = await prisma.statusIncident.findMany({ orderBy: { startedAt: "desc" }, take: 50, include: { updates: { orderBy: { createdAt: "desc" } } } });
  return NextResponse.json({ ok: true, data: { incidents } }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Publishes a new incident on /status with its first update. */
export async function POST(req: NextRequest) {
  const admin = await statusAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const parsed = newIncidentSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_incident" }, { status: 400 });
  const { title, impact, status, components, body } = parsed.data;
  const resolvedAt = status === "resolved" ? new Date() : null;
  const incident = await prisma.statusIncident.create({ data: { title, impact, status, components, resolvedAt, createdByUserId: admin.userId, updates: { create: { status, body, createdByUserId: admin.userId } } } });
  // Subscriber emails go out after the response, so a long list never delays the founder.
  after(() => notifyStatusSubscribers(incident.id, status === "resolved" ? "resolved" : "opened").catch(() => undefined));
  return NextResponse.json({ ok: true, data: { id: incident.id } }, { status: 201 });
}
