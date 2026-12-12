/**
 * GET /api/self-hosted/health?probe=live|ready
 *
 * Probes for a self-hosted V19 (Helm chart, compose). Rules in lib/selfHosted/health.ts.
 * Unauthenticated callers get the verdict only; with `Authorization: Bearer $CRON_SECRET` the answer
 * also carries migration counts, the egress lock and the version, for operators.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { migrationSummary, readiness, type MigrationState } from "@/lib/selfHosted/health";
import { egressReport } from "@/lib/selfHosted/egressLock";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

function operator(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  const header = req.headers.get("authorization") ?? "";
  if (!secret || !header.startsWith("Bearer ")) return false;
  const a = createHash("sha256").update(header.slice(7)).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

function migrationsInImage(): string[] | null {
  try {
    return readdirSync(join(process.cwd(), "prisma", "migrations"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return null;
  }
}

async function readState(): Promise<{ dbOk: boolean; state: MigrationState | null }> {
  try {
    const { prisma } = await import("@/lib/db");
    const rows = await Promise.race([
      prisma.$queryRawUnsafe<Array<{ migration_name: string }>>(
        `SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
      ),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
    ]);
    return { dbOk: true, state: { applied: rows.map((r) => r.migration_name), inImage: migrationsInImage() } };
  } catch {
    return { dbOk: false, state: null };
  }
}

export async function GET(req: NextRequest) {
  const probe = req.nextUrl.searchParams.get("probe") ?? "ready";
  if (probe === "live") return NextResponse.json({ ok: true, probe: "live" }, { headers: NO_STORE });
  const { dbOk, state } = await readState();
  const verdict = readiness(dbOk, state);
  const body: Record<string, unknown> = { ok: verdict.ready, probe: "ready", ...verdict };
  if (operator(req)) {
    body.version = process.env.V19_VERSION ?? null;
    body.migrations = migrationSummary(state);
    body.egress = egressReport();
  }
  return NextResponse.json(body, { status: verdict.ready ? 200 : 503, headers: NO_STORE });
}
