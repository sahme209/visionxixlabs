/**
 * Releases and lifecycles of deploy processes (cockpit).
 *   GET                              lifecycles, waiting pauses, environments (members)
 *   GET ?process=<slug>              that process's releases, its lifecycle and a suggested next version (members)
 *   GET ?process=<slug>&version=<v>  one release: evidence, lifecycle progress, the plan per environment, runs (members)
 *   POST { action: "save_lifecycle", slug, name, phases }                owners and admins
 *   POST { action: "set_lifecycle", process, lifecycle | null }          owners and admins
 *   POST { action: "create_release", process, version, sourceRef, sourceKind, notes? }   owners and admins
 *   POST { action: "deploy", process, version, environmentId }           anyone who may deploy (every gate still runs)
 *   POST { action: "answer_pause", runId, decision: continue|abort, note, reachDigest? }  the pause's group, else owners and admins;
 *                                                                        never the person who started the run unless
 *                                                                        the step allows it
 * Docs: docs/product/deploy-processes.md (Releases and lifecycles).
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { readLifecycle } from "@/lib/deployProcess/lifecycleKernel";
import { suggestVersion } from "@/lib/deployProcess/releaseKernel";
import { recordReachAfterDecision } from "@/lib/reach/reachStore";
import { answerPause, createRelease, deployRelease, listLifecycles, listReleases, readRelease, saveLifecycle, setProcessLifecycle, waitingPauses, type DeployReleaseResult } from "@/lib/deployProcess/releaseStore";
import { environmentFacts } from "@/lib/deployProcess/processStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
const ok = (data: unknown, status = 200) => NextResponse.json({ ok: true, data }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  const isAdmin = c.roles.includes("owner") || c.roles.includes("admin");
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin };
}

function isMissingTable(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2021";
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const processSlug = req.nextUrl.searchParams.get("process");
  const version = req.nextUrl.searchParams.get("version");
  try {
    if (processSlug && version) {
      const one = await readRelease(ctx.organizationId, processSlug, version);
      return one ? ok({ ...one, canEdit: ctx.isAdmin, userId: ctx.userId }) : fail("release_not_found", 404);
    }
    if (processSlug) {
      const process = await prisma.deployProcess.findFirst({ where: { organizationId: ctx.organizationId, slug: processSlug, archivedAt: null } });
      if (!process) return fail("process_not_found", 404);
      const [releases, lifecycle] = await Promise.all([
        listReleases(ctx.organizationId, processSlug),
        process.lifecycleId ? prisma.deployLifecycle.findFirst({ where: { id: process.lifecycleId, organizationId: ctx.organizationId } }) : null,
      ]);
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, ".");
      return ok({
        process: { slug: process.slug, name: process.name, repositoryFullName: process.repositoryFullName, currentVersion: process.currentVersion },
        lifecycle: lifecycle ? { slug: lifecycle.slug, name: lifecycle.name, phases: readLifecycle(lifecycle.phases).phases } : null,
        releases: releases ?? [], suggestedVersion: suggestVersion(releases?.[0]?.version ?? null, today), canEdit: ctx.isAdmin,
      });
    }
    const [lifecycles, environments, pauses] = await Promise.all([listLifecycles(ctx.organizationId), environmentFacts(ctx.organizationId), waitingPauses(ctx.organizationId)]);
    return ok({ lifecycles, environments: environments.map((e) => ({ id: e.id, name: e.name, tier: e.tier })), pauses, canEdit: ctx.isAdmin });
  } catch (error) {
    return fail(isMissingTable(error) ? "releases_not_installed" : "deploy_releases_unavailable", 503);
  }
}

async function deployOutcome(r: DeployReleaseResult): Promise<NextResponse> {
  if ("passthrough" in r) return r.passthrough;
  if (!r.ok) return fail(r.error, r.status, { ...(r.message ? { message: r.message } : {}), ...(r.problems ? { problems: r.problems } : {}) });
  const body = await r.response.clone().json().catch(() => null) as { data?: unknown } | null;
  return ok({ runId: r.runId, deploy: body?.data ?? null }, r.response.status === 202 ? 202 : 200);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.action !== "string") return fail("body_invalid", 400);
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  // One press, one deploy: the browser sends its own key; a missing one gets a fresh key (never a shared one).
  const idempotencyKey = (req.headers.get("idempotency-key") ?? "").slice(0, 120) || randomUUID();
  try {
    switch (body.action) {
      case "save_lifecycle": {
        if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
        const r = await saveLifecycle({ organizationId: ctx.organizationId, userId: ctx.userId, slug: str(body.slug), name: str(body.name), definition: readLifecycle({ phases: body.phases }) });
        return r.ok ? ok(r) : fail(r.error, r.status, r.issues ? { issues: r.issues } : {});
      }
      case "set_lifecycle": {
        if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
        const r = await setProcessLifecycle(ctx.organizationId, ctx.userId, str(body.process), body.lifecycle === null ? null : str(body.lifecycle) || null);
        return r.ok ? ok(r) : fail(r.error, r.status);
      }
      case "create_release": {
        if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
        const r = await createRelease({ organizationId: ctx.organizationId, userId: ctx.userId, processSlug: str(body.process), version: str(body.version).trim(), sourceRef: str(body.sourceRef), sourceKind: body.sourceKind === "branch" ? "branch" : "tag", notes: str(body.notes) || null });
        return r.ok ? ok(r, 201) : fail(r.error, r.status, r.message ? { message: r.message } : {});
      }
      case "deploy":
        return deployOutcome(await deployRelease({ organizationId: ctx.organizationId, userId: ctx.userId, processSlug: str(body.process), version: str(body.version), environmentId: str(body.environmentId), idempotencyKey }));
      case "answer_pause": {
        const decision = body.decision === "abort" ? "abort" : body.decision === "continue" ? "continue" : null;
        if (!decision) return fail("decision_required", 400);
        const answered = await answerPause({ organizationId: ctx.organizationId, userId: ctx.userId, runId: str(body.runId), decision, note: str(body.note), idempotencyKey });
        // The answer is a decision on a release: keep what it touched, as the person saw it, beside it.
        if (answered.ok) recordReachAfterDecision({ organizationId: ctx.organizationId, userId: ctx.userId, subject: { kind: "release_run", id: str(body.runId) }, decision: decision === "abort" ? "reject" : "approve", seenDigest: body.reachDigest });
        return deployOutcome(answered);
      }
      default:
        return fail("action_unknown", 400);
    }
  } catch (error) {
    return fail(isMissingTable(error) ? "releases_not_installed" : "deploy_releases_unavailable", 503);
  }
}
