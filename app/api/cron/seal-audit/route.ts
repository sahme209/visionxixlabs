/**
 * GET/POST /api/cron/seal-audit (hourly). Seals every workspace's new audit events into its
 * hash-chained seal, so the audit trail is tamper-evident without anyone pressing a button.
 * Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { prisma } from "@/lib/db";
import { sealOrganizationAudit } from "@/lib/audit/sealService";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
const MAX_WORKSPACES_PER_RUN = 500;

export const GET = (req: NextRequest) => handle(req);
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if ((req.headers.get("authorization") ?? "") !== `Bearer ${env.cronSecret}`) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  // Workspaces with events in the last two days (an hourly run keeps up; a backlog seals in chunks).
  const recent = await prisma.auditEvent.groupBy({ by: ["organizationId"], where: { createdAt: { gte: new Date(Date.now() - 2 * 86_400_000) } }, take: MAX_WORKSPACES_PER_RUN, orderBy: { organizationId: "asc" } });
  let sealed = 0, unchanged = 0, failed = 0;
  for (const { organizationId } of recent) {
    try {
      const r = await sealOrganizationAudit(organizationId);
      if (!r.ok) failed++; else if (r.sealed) sealed++; else unchanged++;
    } catch { failed++; }
  }
  return NextResponse.json({ ok: true, workspaces: recent.length, sealed, unchanged, failed, ranAt: new Date().toISOString() });
}
