/**
 * Branch deploy rules (BranchEnvironmentPolicy), shared by the desktop app (/api/desktop/branch-policies,
 * Settings → Environments) and the cockpit (/api/control/branch-policies, Governance → Branch deploy rules)
 * so both apply the same rules. Deployment entry points enforce the rows through deploymentPolicyGuard.
 *   read    rules plus the repositories and environments to pick from (any member)
 *   create  one rule (owners and admins); a production rule must require a merged PR, passing tests
 *           and promotion from an earlier environment
 *   remove  one rule (owners and admins); removing the last production rule makes production deploys
 *           refuse (fail closed), never skip the controls
 * Every change is written to the audit log (best-effort).
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  buildBranchEnvironmentPolicyCreateResponse,
  buildBranchEnvironmentPolicyListResponse,
  normalizeRequiredCheckNames,
  type BranchEnvironmentPolicyRepo,
} from "@/lib/releaseops/branchEnvironmentPolicyResponder";
import { promotionSourceFor, recommendedProductionRules } from "@/lib/onboarding/recommendedProductionRule";

export interface BranchPolicyCaller { organizationId: string; userId: string; isAdmin: boolean }
export interface BranchPolicyHttpOut { status: number; body: unknown }
export type BranchPolicySource = "desktop" | "cockpit";

const fail = (error: string, status: number): BranchPolicyHttpOut => ({ status, body: { ok: false, error } });
const repo = () => prisma as unknown as BranchEnvironmentPolicyRepo;

export type BranchPolicyBody = {
  repositoryId?: unknown; environmentId?: unknown; branchPattern?: unknown;
  requireReleaseTag?: unknown; requireCodeowners?: unknown; requirePrLink?: unknown; requireChangeTicket?: unknown;
  requirePromotionFromEnvironmentId?: unknown; requireTestsPassing?: unknown; requireSignedCommits?: unknown; requireIndependentApprover?: unknown; requireHumanReviewForAgentChanges?: unknown; requiredCheckNames?: unknown; priority?: unknown;
} | null;

/** Production rules can't be weaker than this; the same check in both apps. */
export function productionRuleProblem(tier: string, body: BranchPolicyBody): "production_policy_controls_required" | null {
  if (tier !== "prod") return null;
  return body?.requirePrLink !== true || body?.requireTestsPassing !== true
    || typeof body?.requirePromotionFromEnvironmentId !== "string" || !body.requirePromotionFromEnvironmentId
    ? "production_policy_controls_required" : null;
}

export async function listBranchPolicies(organizationId: string): Promise<BranchPolicyHttpOut> {
  return buildBranchEnvironmentPolicyListResponse(repo(), organizationId);
}

/** The cockpit's view: rules plus the repositories and environments to choose from. */
export async function readBranchPolicyBoard(ctx: BranchPolicyCaller): Promise<BranchPolicyHttpOut> {
  const list = await listBranchPolicies(ctx.organizationId);
  if (list.status !== 200) return list;
  try {
    const [repositories, environments] = await Promise.all([
      prisma.repository.findMany({ where: { organizationId: ctx.organizationId }, select: { id: true, remoteOwner: true, remoteName: true }, orderBy: [{ remoteOwner: "asc" }, { remoteName: "asc" }], take: 500 }),
      prisma.environment.findMany({ where: { organizationId: ctx.organizationId }, select: { id: true, name: true, tier: true }, orderBy: { name: "asc" }, take: 500 }),
    ]);
    const policies = (list.body as { data: { policies: unknown[] } }).data.policies;
    return { status: 200, body: { ok: true, data: {
      canManage: ctx.isAdmin, policies,
      repositories: repositories.map((r) => ({ id: r.id, displayName: `${r.remoteOwner}/${r.remoteName}` })),
      environments,
    } } };
  } catch {
    return fail("branch_policies_unavailable", 503);
  }
}

export async function createBranchPolicy(ctx: BranchPolicyCaller, body: BranchPolicyBody, source: BranchPolicySource): Promise<BranchPolicyHttpOut> {
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const repositoryId = typeof body?.repositoryId === "string" ? body.repositoryId : null;
  const environmentId = typeof body?.environmentId === "string" ? body.environmentId : null;
  const branchPattern = typeof body?.branchPattern === "string" ? body.branchPattern : null;
  if (!repositoryId || !environmentId || !branchPattern) return fail("invalid_payload", 400);
  const environment = await prisma.environment.findUnique({ where: { id: environmentId }, select: { tier: true, organizationId: true } });
  if (!environment || environment.organizationId !== ctx.organizationId) return fail("environment_not_found", 404);
  const problem = productionRuleProblem(environment.tier, body);
  if (problem) return fail(problem, 409);

  const r = await buildBranchEnvironmentPolicyCreateResponse(repo(), {
    organizationId: ctx.organizationId,
    repositoryId, environmentId, branchPattern,
    requireReleaseTag: body?.requireReleaseTag === true,
    requireCodeowners: body?.requireCodeowners === true,
    requirePrLink: body?.requirePrLink === true,
    requireChangeTicket: body?.requireChangeTicket === true,
    requireTestsPassing: body?.requireTestsPassing === true,
    requireSignedCommits: body?.requireSignedCommits === true,
    requireIndependentApprover: body?.requireIndependentApprover === true,
    requireHumanReviewForAgentChanges: body?.requireHumanReviewForAgentChanges === true,
    requiredCheckNames: normalizeRequiredCheckNames(body?.requiredCheckNames),
    ...(typeof body?.requirePromotionFromEnvironmentId === "string" ? { requirePromotionFromEnvironmentId: body.requirePromotionFromEnvironmentId } : {}),
    ...(typeof body?.priority === "number" ? { priority: body.priority } : {}),
  });
  if (r.body.ok) {
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId: ctx.organizationId, kind: "branch_validation.policy_created", subjectKind: "branch_validation",
        subjectId: r.body.data.id, summary: `Created branch policy "${branchPattern}" from ${source}`, actorUserId: ctx.userId,
      });
    } catch { /* best-effort */ }
  }
  return r;
}

/** Audit entry for a removed rule (both apps remove inside their own configuration-change guard). */
export async function auditBranchPolicyRemoved(ctx: BranchPolicyCaller, id: string, branchPattern: string, source: BranchPolicySource): Promise<void> {
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId, kind: "branch_validation.policy_removed", subjectKind: "branch_validation",
      subjectId: id, summary: `Removed branch policy "${branchPattern}" from ${source}`, actorUserId: ctx.userId,
    });
  } catch { /* best-effort, matches policy creation */ }
}

/**
 * Adds the recommended Production rule (lib/onboarding/recommendedProductionRule.ts) for every
 * GitHub repository and production environment that has no rule yet: the default branch only, a
 * merged pull request, passing tests, promoted from Staging. Each rule goes through createBranchPolicy,
 * so the production check and the audit entry are the same as a rule added by hand. Never changes or
 * removes an existing rule. `only` narrows it to one repository or environment (the one-click fix on
 * a refused Production deploy).
 */
export async function applyRecommendedProductionRules(
  ctx: BranchPolicyCaller,
  source: BranchPolicySource,
  only?: { repositoryId?: string; environmentId?: string },
): Promise<BranchPolicyHttpOut> {
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  let repositories: Array<{ id: string; defaultBranch: string }>;
  let environments: Array<{ id: string; name: string; tier: string; slug: string }>;
  let existing: Array<{ repositoryId: string; environmentId: string }>;
  try {
    [repositories, environments, existing] = await Promise.all([
      prisma.repository.findMany({ where: { organizationId: ctx.organizationId, provider: "github" }, select: { id: true, defaultBranch: true }, take: 200 }),
      prisma.environment.findMany({ where: { organizationId: ctx.organizationId }, select: { id: true, name: true, tier: true, slug: true }, take: 200 }),
      prisma.branchEnvironmentPolicy.findMany({ where: { organizationId: ctx.organizationId }, select: { repositoryId: true, environmentId: true }, take: 2000 }),
    ]);
  } catch {
    return fail("branch_policies_unavailable", 503);
  }
  const environmentsOut = environments.map((e) => ({ ...e, tier: String(e.tier) }));
  const from = promotionSourceFor(environmentsOut);
  const rules = recommendedProductionRules({ repositories, environments: environmentsOut, existing, only });
  const created: string[] = [];
  for (const rule of rules) {
    const r = await createBranchPolicy(ctx, rule, source);
    const body = r.body as { ok?: boolean; error?: string; data?: { id?: string } };
    if (!body?.ok) return { status: r.status, body: { ok: false, error: body?.error ?? "branch_policy_create_failed", data: { created: created.length } } };
    if (body.data?.id) created.push(body.data.id);
  }
  return { status: 200, body: { ok: true, data: {
    created: created.length,
    promotesFrom: from ? from.name : null,
    // Why nothing was added, so the caller can say what to do next.
    reason: created.length > 0 ? null : !from ? "no_staging" : repositories.length === 0 ? "no_repository" : environmentsOut.some((e) => e.tier === "prod") ? "already_has_rule" : "no_production",
  } } };
}
