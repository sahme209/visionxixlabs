/**
 * POST /api/hosting/agent/report   Authorization: Bearer <server credential>
 * Body: { facts?, rollouts?: [{ rolloutId, status: building|pulling|starting|healthy|failed, reason?, logTail?, builtImageId?, healthPath? }],
 *         logs?: [{ rolloutId, stream: build|deploy|app, lines }], metrics?: { cpuPercent, memoryUsedMb, ..., apps }, routes?: [{ domain, ok, issuer?, validTo?, error? }],
 *         traffic?: [{ slot, requests, status2xx..5xx, p50Ms, p95Ms, p99Ms, bytesOut, topPaths, probeOk, probeMs }],
 *         events?: [{ slot, rolloutId?, kind, detail }], jobs?: [{ runId?, slot, name, status, exitCode?, logTail?, startedAt?, finishedAt? }],
 *         analytics?: [{ slot, pageViews, visitors, topPages, referrers, devices, browsers, os }],
 *         databases?: [{ id, status?, reason?, backups?, backup?: { token, ok, file?, error? }, restore?: { token, ok, error? } }],
 *         disks?: [{ slot, backups?, backup?: { token, ok, file?, error? }, restore?: { token, ok, error? } }],
 *         offsite?: [{ copyId, ok, sizeBytes?, error? }],
 *         check?: [rolloutId] }
 * Answers { applied, cancelled }: `cancelled` lists the reported or checked rollouts a member cancelled, so the agent stops them.
 * Log lines are trimmed and secret-looking values removed before they are stored.
 */
import { parseOffsiteReports } from "@/lib/hosting/hostingOffsiteStore";
import { NextResponse, type NextRequest } from "next/server";
import { applyAgentReport, authenticateAgent } from "@/lib/hosting/hostingStore";
import { parseAgentReport } from "@/lib/hosting/hostingKernel";
import { parseLogBatches, parseMetrics, parseRouteStatus } from "@/lib/hosting/hostingPlatform";
import { parseEvents, parseJobResults, parseTraffic } from "@/lib/hosting/hostingOps";
import { parseAnalytics } from "@/lib/hosting/hostingAnalytics";
import { parseDatabaseReports } from "@/lib/hosting/hostingDatabases";
import { parseDiskReports } from "@/lib/hosting/hostingDiskBackups";
import { parseCheckList } from "@/lib/hosting/hostingCancel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest): Promise<Response> {
  const server = await authenticateAgent(request);
  if (!server) return NextResponse.json({ ok: false, error: "agent_credential_invalid" }, { status: 401, headers: noStore });
  const text = await request.text().catch(() => "");
  if (text.length > 1024 * 1024) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* invalid */ }
  const parsed = parseAgentReport(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400, headers: noStore });
  try {
    const extra = (body ?? {}) as Record<string, unknown>;
    const result = await applyAgentReport(server, parsed.facts, parsed.rollouts, { logs: parseLogBatches(extra.logs), metrics: parseMetrics(extra.metrics), routes: parseRouteStatus(extra.routes), traffic: parseTraffic(extra.traffic), events: parseEvents(extra.events), jobs: parseJobResults(extra.jobs), analytics: parseAnalytics(extra.analytics), databases: parseDatabaseReports(extra.databases), disks: parseDiskReports(extra.disks), offsite: parseOffsiteReports(extra.offsite), check: parseCheckList(extra.check) });
    return NextResponse.json({ ok: true, data: result }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
