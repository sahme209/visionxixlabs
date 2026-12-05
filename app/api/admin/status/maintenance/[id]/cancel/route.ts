import { after, NextResponse, type NextRequest } from "next/server";
import { cancelMaintenance, notifyMaintenance } from "@/lib/status/maintenance.server";
import { statusAdmin } from "@/lib/status/statusAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Cancels a scheduled or running window and tells subscribers. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await statusAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (!(await cancelMaintenance(id, admin.userId))) return NextResponse.json({ ok: false, error: "not_cancellable" }, { status: 409 });
  after(() => notifyMaintenance(id, "cancelled").catch(() => undefined));
  return NextResponse.json({ ok: true });
}
