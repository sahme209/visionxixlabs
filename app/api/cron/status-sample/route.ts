import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { buildPublicStatus } from "@/lib/status/publicStatusBuilder";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const KEEP_DAYS = 120;

/** Hourly: records the public status so /status can show 90 days of history. Refuses without CRON_SECRET. */
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || req.headers.get("authorization") !== `Bearer ${expected}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const report = await buildPublicStatus();
  await prisma.statusSample.create({ data: { overall: report.overall, componentsJson: report.components.map((c) => ({ id: c.id, verdict: c.verdict })) } });
  const pruned = await prisma.statusSample.deleteMany({ where: { takenAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } });
  return NextResponse.json({ ok: true, overall: report.overall, pruned: pruned.count });
}
