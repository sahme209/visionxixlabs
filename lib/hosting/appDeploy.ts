import "server-only";
/**
 * One governed deploy of a hosted app into one environment, as a workspace member. Used by the cockpit's Deploy
 * button, Git auto-deploy (a push to the environment's branch) and deploy hooks. Every gate of the governed deploy
 * applies (approvals, freezes, change tickets, branch policies, checks, audit); the emergency bypass never does.
 * The member's authority is checked again at the moment of the deploy, not when auto-deploy was turned on.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { runGovernedDeploy } from "@/lib/releaseops/governedDeploy";
import { createCockpitGithubWriteGuard, resolveCockpitDeployActor } from "@/lib/hosting/cockpitDeployAuthority";

export interface AppDeployInput {
  environmentId: string; ref: string; refKind?: "branch" | "tag"; promotedFromExecutionId?: string; changeTicket?: string; stabilityReason?: string;
  /** Production guard fix forward: what this deploy fixes (at least 20 characters), audited as guard.fix_forward. */
  guardFixReason?: string;
}

export async function governedAppDeploy(opts: { organizationId: string; userId: string; appId: string; input: AppDeployInput; idempotencyKey: string; signal?: AbortSignal; url?: string }): Promise<NextResponse> {
  const { organizationId, userId, appId, input } = opts;
  const actor = await resolveCockpitDeployActor(organizationId, userId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status });
  const app = /^[A-Za-z0-9_-]{1,64}$/.test(appId) ? await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { repositoryFullName: true } }).catch(() => undefined) : null;
  if (app === undefined) return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503 });
  if (!app) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404 });
  const target = input.environmentId ? await prisma.hostingTarget.findFirst({ where: { appId, organizationId, environmentId: input.environmentId }, select: { id: true } }).catch(() => null) : null;
  if (!target) return NextResponse.json({ ok: false, error: "app_not_in_environment" }, { status: 409 });
  const inner = new Request(opts.url ?? "https://v19.internal/api/control/hosting/deploy", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": opts.idempotencyKey },
    signal: opts.signal ?? AbortSignal.timeout(55_000),
    body: JSON.stringify({
      repositoryFullName: app.repositoryFullName, environmentId: input.environmentId, sourceRef: input.ref.slice(0, 250), sourceKind: input.refKind === "tag" ? "tag" : "branch",
      ...(input.promotedFromExecutionId ? { promotedFromExecutionId: input.promotedFromExecutionId } : {}),
      ...(input.changeTicket ? { changeTicket: input.changeTicket } : {}),
      ...(input.stabilityReason ? { stabilityReason: input.stabilityReason } : {}),
      ...(input.guardFixReason ? { guardFixReason: input.guardFixReason.slice(0, 500) } : {}),
    }),
  }) as unknown as NextRequest;
  return runGovernedDeploy(inner, actor.actor, (profile) => createCockpitGithubWriteGuard(inner, { organizationId, userId }, profile));
}

/** The outcome of a deploy started without a person at the screen, for the audit trail and the hook's answer. */
export async function deployOutcome(res: Response): Promise<{ status: number; ok: boolean; error: string | null; executionId: string | null; approvalRequired: boolean }> {
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { execution?: { id?: unknown } | null } } | null;
  const id = body?.data?.execution?.id;
  const error = typeof body?.error === "string" ? body.error : null;
  return { status: res.status, ok: Boolean(body?.ok), error, executionId: typeof id === "string" ? id : null, approvalRequired: error === "deploy_approval_required" };
}
