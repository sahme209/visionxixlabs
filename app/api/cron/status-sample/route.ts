import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { buildPublicStatus } from "@/lib/status/publicStatusBuilder";
import { runIncidentAutopilot } from "@/lib/status/incidentAutopilot.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const KEEP_DAYS = 120;

/**
 * Hourly: records the public status so /status can show 90 days of history, then lets the
 * incident autopilot open, update or resolve automatic incidents. Refuses without CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || req.headers.get("authorization") !== `Bearer ${expected}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const previous = await prisma.statusSample.findFirst({ orderBy: { takenAt: "desc" }, select: { componentsJson: true } });
  const report = await buildPublicStatus();
  await prisma.statusSample.create({ data: { overall: report.overall, componentsJson: report.components.map((c) => ({ id: c.id, verdict: c.verdict })) } });
  const pruned = await prisma.statusSample.deleteMany({ where: { takenAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } });
  let incidents = 0;
  try { incidents = (await runIncidentAutopilot({ current: report.components, previousComponents: previous?.componentsJson ?? null })).length; } catch { /* best-effort */ }
  return NextResponse.json({ ok: true, overall: report.overall, pruned: pruned.count, incidentActions: incidents });
}
