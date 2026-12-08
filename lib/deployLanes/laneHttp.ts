/**
 * Deploy lanes over HTTP, shared by the cockpit (/api/control/deploy-lanes*) and the desktop app
 * (/api/desktop/deploy-lanes*). Routes resolve the caller; this file validates and answers.
 */
import "server-only";

import { NextResponse } from "next/server";
import { readDeployLaneBoard, readLaneTimeline, releaseLaneClaim, setLaneSettings } from "./laneStore";

export interface LaneCaller { organizationId: string; userId: string; canManage: boolean }

const noStore = { "Cache-Control": "private, no-store" };
const send = (status: number, body: unknown) => NextResponse.json(body, { status, headers: noStore });
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function laneBoardResponse(caller: LaneCaller): Promise<NextResponse> {
  const board = await readDeployLaneBoard(caller.organizationId, caller.userId).catch(() => null);
  if (!board) return send(503, { ok: false, error: "deploy_lanes_unavailable" });
  return send(200, { ok: true, data: { ...board, canManage: caller.canManage } });
}

export async function laneTimelineResponse(caller: LaneCaller, params: URLSearchParams): Promise<NextResponse> {
  const environmentId = params.get("environment") ?? "";
  if (!ID.test(environmentId)) return send(404, { ok: false, error: "environment_not_found" });
  const days = Number(params.get("days") ?? 7);
  const timeline = await readLaneTimeline(caller.organizationId, environmentId, { days: Number.isFinite(days) ? days : 7, limit: 200 }).catch(() => undefined);
  if (timeline === undefined) return send(503, { ok: false, error: "deploy_lanes_unavailable" });
  if (!timeline) return send(404, { ok: false, error: "environment_not_found" });
  return send(200, { ok: true, data: timeline });
}

export async function laneSettingsResponse(caller: LaneCaller, body: unknown): Promise<NextResponse> {
  const b = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (typeof b.environmentId !== "string" || !ID.test(b.environmentId)) return send(404, { ok: false, error: "environment_not_found" });
  const r = await setLaneSettings({ organizationId: caller.organizationId, environmentId: b.environmentId, userId: caller.userId, canManage: caller.canManage, mode: b.mode, maxHoldMinutes: b.maxHoldMinutes });
  return r.ok ? send(200, { ok: true, data: { saved: true } }) : send(r.status, { ok: false, error: r.error });
}

export async function laneReleaseResponse(caller: LaneCaller, body: unknown): Promise<NextResponse> {
  const b = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (typeof b.claimId !== "string" || !ID.test(b.claimId)) return send(404, { ok: false, error: "claim_not_found" });
  const r = await releaseLaneClaim({ organizationId: caller.organizationId, claimId: b.claimId, userId: caller.userId, canManage: caller.canManage });
  return r.ok ? send(200, { ok: true, data: { released: true } }) : send(r.status, { ok: false, error: r.error });
}
