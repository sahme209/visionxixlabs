/**
 * GET/POST /api/cron/seal-audit (hourly). Seals every workspace's new audit events into its
 * hash-chained seal, so the audit trail is tamper-evident without anyone pressing a button. Then applies
 * each workspace's audit retention policy (lib/audit/retentionService.ts): only workspaces whose owners
 * set a retention period, never under a legal hold, and only with the audit signing key. Last, it
 * deletes workspaces whose owners asked for it once the 7-day grace has passed (workspaceDeletionServer.ts).
 * Bearer CRON_SECRET; 503 when the secret is unset.
 */
import { NextResponse, type NextRequest } from "next/server";
import { loadAppEnv } from "@/lib/config/env";
import { prisma } from "@/lib/db";
import { sealOrganizationAudit } from "@/lib/audit/sealService";
import { auditRetention } from "@/lib/audit/retentionServer";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { withEngineRun } from "@/lib/engine/engineRun.server";
import { runDueDeletions } from "@/lib/security/workspaceDeletionServer";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
const PAGE = 500;
/** Leave headroom under maxDuration; the next hourly run picks up any deferred workspaces. */
const TIME_BUDGET_MS = 240_000;
/** Workspaces sealed at once. Each workspace's chain is independent, so they never contend. */
export const SEAL_CONCURRENCY = 4;

function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

export const GET = withEngineRun("/api/cron/seal-audit", (req: NextRequest) => handle(req));
export const POST = (req: NextRequest) => handle(req);

async function handle(req: NextRequest) {
  const env = loadAppEnv();
  if (!env.cronSecret) return NextResponse.json({ ok: false, reason: "cron_not_configured" }, { status: 503 });
  if (!cronBearerMatches(req.headers.get("authorization"), env.cronSecret)) return NextResponse.json({ ok: false, reason: "cron_unauthorized" }, { status: 401 });
  // Every workspace with audit events or workforce records in the last two days (an hourly run keeps
  // up; a backlog seals in chunks). Pages through all of them, stopping early only near the time limit.
  const since = new Date(Date.now() - 2 * 86_400_000);
  const startedAt = Date.now();
  const orgs = new Set<string>();
  for (const table of ["auditEvent", "secureAuditRecord"] as const) {
    for (let skip = 0; ; skip += PAGE) {
      const page = await (prisma[table] as unknown as { groupBy(a: unknown): Promise<Array<{ organizationId: string }>> }).groupBy({ by: ["organizationId"], where: { createdAt: { gte: since } }, take: PAGE, skip, orderBy: { organizationId: "asc" } });
      for (const { organizationId } of page) orgs.add(organizationId);
      if (page.length < PAGE) break;
    }
  }
  let sealed = 0, unchanged = 0, failed = 0, deferred = 0;
  // Random order, a few at a time: a backlog cut short by the time limit defers different workspaces
  // each hour instead of always the same alphabetical tail.
  const queue = shuffled([...orgs]);
  const worker = async () => {
    for (let organizationId = queue.shift(); organizationId !== undefined; organizationId = queue.shift()) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) { deferred++; continue; }
      try {
        const r = await sealOrganizationAudit(organizationId);
        if (!r.ok) failed++; else if (r.sealed) sealed++; else unchanged++;
      } catch { failed++; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(SEAL_CONCURRENCY, queue.length) }, worker));
  // Retention and deletions each run even if the part before them could not: a failed policy read
  // must never hold back a workspace deletion whose grace has passed.
  let retentionRuns = 0, retentionPurged = 0, retentionFailed = 0;
  let retentionError: string | undefined;
  try {
    const policies: Array<{ organizationId: string }> = await prisma.auditRetentionPolicy.findMany({ where: { OR: [{ retentionDays: { not: null } }, { pendingRetentionDays: { not: null } }] }, select: { organizationId: true }, orderBy: { lastRunAt: { sort: "asc", nulls: "first" } }, take: 500 });
    for (const { organizationId } of policies) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) break;
      try { const r = await auditRetention.run(organizationId); retentionRuns++; retentionPurged += r.purged; } catch { retentionFailed++; }
    }
  } catch { retentionError = "retention_unavailable"; }
  // Workspaces whose owners asked for deletion and whose 7-day grace has passed (data security round 4).
  let deletions: Awaited<ReturnType<typeof runDueDeletions>> | { error: string };
  let deletionsFailed = false;
  try { deletions = await runDueDeletions(Math.max(30_000, TIME_BUDGET_MS - (Date.now() - startedAt))); }
  catch { deletions = { error: "deletions_unavailable" }; deletionsFailed = true; }
  // A part that could not run at all is a failed run (the Engine page and watchdog see it); the
  // parts that did run keep their work.
  const partFailed = deletionsFailed || retentionError !== undefined;
  return NextResponse.json({ ok: !partFailed, workspaces: orgs.size, sealed, unchanged, failed, deferred, retention: { runs: retentionRuns, windowsRemoved: retentionPurged, failed: retentionFailed, ...(retentionError ? { error: retentionError } : {}) }, deletions, ranAt: new Date().toISOString() }, { status: partFailed ? 500 : 200 });
}
