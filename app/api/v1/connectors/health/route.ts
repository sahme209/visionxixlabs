/**
 * GET /api/v1/connectors/health — Phase 407.
 *
 * Public read endpoint for per-connector health telemetry. Scoped to
 * the API key's organization.
 *
 * Required scope: pipeline:read (re-using the read-class scope rather
 * than minting a new one — health is part of "read what's happening").
 *
 * Response (200):
 *   {
 *     ok: true,
 *     generatedAt: ISO,
 *     summary: {
 *       healthy:      number,
 *       degraded:     number,
 *       stale:        number,
 *       auth_failed:  number,
 *       rate_limited: number,
 *     },
 *     connectors: [
 *       {
 *         name, category, status, stage, reason,
 *         successRatio: number | null,
 *         ageMs: number | null,
 *         recentSuccessCount, recentErrorCount,
 *       }
 *     ]
 *   }
 *
 * Live per-connector telemetry is not wired yet, so the endpoint returns
 * an empty list with telemetry: "not_available". It never returns sample
 * data. When the live source lands, only the `rows` source changes.
 */

import { clientIp } from "@/lib/http/clientIp";
import { NextResponse, type NextRequest } from "next/server";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import {
  computeConnectorHealth,
  type ConnectorCategory,
  type ConnectorTelemetry,
} from "@/lib/connectors/connectorHealth";

export const dynamic = "force-dynamic";

interface ConnectorRow {
  name: string;
  category: ConnectorCategory;
  telemetry: ConnectorTelemetry;
}


function getSourceIp(req: NextRequest): string | null {
  return clientIp(req)
    ?? null;
}

export async function GET(req: NextRequest) {
  const correlationId = `v1_connectors_health_${Date.now().toString(36)}`;

  const auth = await authenticateApiKey({
    authorizationHeader: req.headers.get("authorization"),
    sourceIp: getSourceIp(req),
    requiredScope: "pipeline:read",
    correlationId,
    route: "GET /api/v1/connectors/health",
  });
  if (!auth.ok) {
    const headers: Record<string, string> = {};
    if (typeof auth.retryAfterSeconds === "number") {
      headers["Retry-After"] = String(auth.retryAfterSeconds);
    }
    return NextResponse.json(
      {
        ok: false,
        error: auth.reason,
        ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}),
        ...(typeof auth.retryAfterSeconds === "number" ? { retryAfterSeconds: auth.retryAfterSeconds } : {}),
      },
      { status: auth.httpStatus, headers },
    );
  }

  const now = new Date();
  // Live per-connector telemetry is not wired yet. Return an empty, clearly labelled list rather
  // than sample data that would look real to a client.
  const rows: ReadonlyArray<ConnectorRow> = [];

  const evaluated = rows.map((r) => {
    const h = computeConnectorHealth(r.telemetry, now);
    return {
      name: r.name,
      category: r.category,
      status: h.status,
      stage: h.stage,
      reason: h.reason,
      successRatio: h.successRatio,
      ageMs: h.ageMs,
      recentSuccessCount: r.telemetry.recentSuccessCount,
      recentErrorCount:   r.telemetry.recentErrorCount,
    };
  });

  const summary = {
    healthy:      evaluated.filter((c) => c.status === "healthy").length,
    degraded:     evaluated.filter((c) => c.status === "degraded").length,
    stale:        evaluated.filter((c) => c.status === "stale").length,
    auth_failed:  evaluated.filter((c) => c.status === "auth_failed").length,
    rate_limited: evaluated.filter((c) => c.status === "rate_limited").length,
  };

  return NextResponse.json({
    ok: true,
    generatedAt: now.toISOString(),
    telemetry: "not_available",
    summary,
    connectors: evaluated,
  });
}
