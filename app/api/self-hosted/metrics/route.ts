/**
 * GET /api/self-hosted/metrics — Prometheus metrics for a self-hosted V19 (rules in lib/selfHosted/metrics.ts).
 *
 * Needs `Authorization: Bearer <token>` with V19_METRICS_TOKEN, or CRON_SECRET when that is unset.
 * Answers 404 unless V19_METRICS=on, so the hosted service never exposes it.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { migrationSummary, readiness } from "@/lib/selfHosted/health";
import { egressReport } from "@/lib/selfHosted/egressLock";
import { newestBackup, newestOffsite, renderMetrics } from "@/lib/selfHosted/metrics";

export const dynamic = "force-dynamic";

function authorized(req: NextRequest): boolean {
  const token = process.env.V19_METRICS_TOKEN || process.env.CRON_SECRET;
  const header = req.headers.get("authorization") ?? "";
  if (!token || !header.startsWith("Bearer ")) return false;
  const a = createHash("sha256").update(header.slice(7)).digest();
  const b = createHash("sha256").update(token).digest();
  return timingSafeEqual(a, b);
}

function migrationsInImage(): string[] | null {
  try {
    return readdirSync(join(process.cwd(), "prisma", "migrations"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return null;
  }
}

function backupManifests(pattern: RegExp = /^v19-\d{8}T\d{6}Z\.json$/): unknown[] | null {
  const dir = process.env.V19_BACKUP_DIR;
  if (!dir) return null;
  try {
    return readdirSync(dir)
      .filter((n) => pattern.test(n))
      .slice(-50)
      .map((n) => {
        try {
          return JSON.parse(readFileSync(join(dir, n), "utf8"));
        } catch {
          return null;
        }
      });
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  if (process.env.V19_METRICS !== "on") return new NextResponse("Not found", { status: 404 });
  if (!authorized(req)) return new NextResponse("Unauthorized", { status: 401, headers: { "www-authenticate": "Bearer" } });

  let databaseUp = false;
  let latency: number | null = null;
  let applied: string[] | null = null;
  try {
    const { prisma } = await import("@/lib/db");
    const started = performance.now();
    const rows = await Promise.race([
      prisma.$queryRawUnsafe<Array<{ migration_name: string }>>(
        `SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
      ),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
    ]);
    latency = Math.round(performance.now() - started) / 1000;
    databaseUp = true;
    applied = rows.map((r) => r.migration_name);
  } catch {
    /* database down: reported as v19_database_up 0 */
  }
  const state = applied ? { applied, inImage: migrationsInImage() } : null;
  const summary = migrationSummary(state);
  const egress = egressReport();
  const manifests = backupManifests();
  const backup = manifests ? newestBackup(manifests) : null;
  const offsite = backupManifests(/^v19-\d{8}T\d{6}Z\.offsite\.json$/);
  const mem = process.memoryUsage();
  const body = renderMetrics({
    version: process.env.V19_VERSION ?? null,
    uptimeSeconds: process.uptime(),
    residentBytes: mem.rss,
    heapUsedBytes: mem.heapUsed,
    databaseUp,
    databaseLatencySeconds: latency,
    ready: readiness(databaseUp, state).ready,
    migrations: summary ? { applied: summary.applied, pending: summary.pending?.length ?? null, newerThanImage: summary.newerThanImage } : null,
    egressLocked: egress.mode === "locked",
    egressRefused: egress.mode === "locked" ? egress.blocked.reduce((n, b) => n + b.count, 0) : null,
    lastBackupAt: backup?.at ?? null,
    lastBackupBytes: backup?.bytes ?? null,
    lastOffsiteAt: offsite ? newestOffsite(offsite) : null,
  });
  return new NextResponse(body, { headers: { "content-type": "text/plain; version=0.0.4; charset=utf-8", "cache-control": "no-store" } });
}
