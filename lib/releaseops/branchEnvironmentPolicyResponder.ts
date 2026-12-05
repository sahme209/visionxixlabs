/**
 * BranchEnvironmentPolicy config management.
 *
 * The (repository, environment, branch pattern) rule and its requirements
 * (requireReleaseTag/requireCodeowners/requirePrLink/requireChangeTicket/
 * requirePromotionFromEnvironmentId/requireTestsPassing) are enforced by
 * deploymentPolicyGuard before either a desktop or approved Agent AWS
 * deployment can dispatch the tenant's workflow.
 */

import { isMissingTable } from "./releaseListResponder";

export interface BranchEnvironmentPolicyRow {
  id: string;
  organizationId: string;
  repositoryId: string;
  environmentId: string;
  branchPattern: string;
  requireReleaseTag: boolean;
  requireCodeowners: boolean;
  requirePrLink: boolean;
  requireChangeTicket: boolean;
  requirePromotionFromEnvironmentId: string | null;
  requireTestsPassing: boolean;
  requireSignedCommits?: boolean;
  requireIndependentApprover?: boolean;
  requireHumanReviewForAgentChanges?: boolean;
  requiredCheckNames?: string[];
  priority: number;
  enabled: boolean;
  createdAt: Date;
}

export interface BranchEnvironmentPolicyRepo {
  branchEnvironmentPolicy: {
    findMany(args: { where: { organizationId: string }; orderBy: [{ priority: "asc" }] }): Promise<BranchEnvironmentPolicyRow[]>;
    create(args: {
      data: {
        organizationId: string;
        repositoryId: string;
        environmentId: string;
        branchPattern: string;
        requireReleaseTag: boolean;
        requireCodeowners: boolean;
        requirePrLink: boolean;
        requireChangeTicket: boolean;
        requirePromotionFromEnvironmentId: string | null;
        requireTestsPassing: boolean;
        requireSignedCommits: boolean;
        requireIndependentApprover: boolean;
        requireHumanReviewForAgentChanges: boolean;
        requiredCheckNames: string[];
        priority: number;
      };
    }): Promise<BranchEnvironmentPolicyRow>;
  };
  repository: { findUnique(args: { where: { id: string } }): Promise<{ id: string; organizationId: string } | null> };
  environment: { findUnique(args: { where: { id: string } }): Promise<{ id: string; organizationId: string } | null> };
}

export type ListBody =
  | { ok: true; data: { policies: BranchEnvironmentPolicyRow[] } }
  | { ok: false; error: string };

export async function buildBranchEnvironmentPolicyListResponse(
  repo: BranchEnvironmentPolicyRepo,
  organizationId: string,
): Promise<{ status: number; body: ListBody }> {
  try {
    const policies = await repo.branchEnvironmentPolicy.findMany({ where: { organizationId }, orderBy: [{ priority: "asc" }] });
    return { status: 200, body: { ok: true, data: { policies } } };
  } catch (err) {
    if (isMissingTable(err)) return { status: 503, body: { ok: false, error: "migration_pending" } };
    return { status: 500, body: { ok: false, error: "internal_error" } };
  }
}

export interface CreateInput {
  organizationId: string;
  repositoryId: string;
  environmentId: string;
  branchPattern: string;
  requireReleaseTag: boolean;
  requireCodeowners: boolean;
  requirePrLink: boolean;
  requireChangeTicket: boolean;
  requirePromotionFromEnvironmentId?: string | null;
  requireTestsPassing?: boolean;
  requireSignedCommits?: boolean;
  requireIndependentApprover?: boolean;
  requireHumanReviewForAgentChanges?: boolean;
  requiredCheckNames?: string[];
  priority?: number;
}

export type CreateError = "repository_not_found" | "cross_org_repository" | "environment_not_found" | "cross_org_environment" | "branch_pattern_required" | "promotion_environment_not_found" | "cross_org_promotion_environment" | "promotion_environment_same_as_target";
export type CreateBody =
  | { ok: true; data: BranchEnvironmentPolicyRow }
  | { ok: false; error: CreateError | "migration_pending" | "internal_error" };

/** Trimmed, de-duplicated check names: at most 20, each 1–100 printable characters. */
export function normalizeRequiredCheckNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const names = raw.filter((n): n is string => typeof n === "string").map((n) => n.trim()).filter((n) => n.length > 0 && n.length <= 100 && !/[\x00-\x1f\x7f]/.test(n));
  return [...new Set(names)].slice(0, 20);
}

export async function buildBranchEnvironmentPolicyCreateResponse(
  repo: BranchEnvironmentPolicyRepo,
  input: CreateInput,
): Promise<{ status: number; body: CreateBody }> {
  if (!input.branchPattern.trim()) return { status: 422, body: { ok: false, error: "branch_pattern_required" } };

  try {
    const repository = await repo.repository.findUnique({ where: { id: input.repositoryId } });
    if (!repository) return { status: 404, body: { ok: false, error: "repository_not_found" } };
    if (repository.organizationId !== input.organizationId) return { status: 403, body: { ok: false, error: "cross_org_repository" } };

    const environment = await repo.environment.findUnique({ where: { id: input.environmentId } });
    if (!environment) return { status: 404, body: { ok: false, error: "environment_not_found" } };
    if (environment.organizationId !== input.organizationId) return { status: 403, body: { ok: false, error: "cross_org_environment" } };

    const requirePromotionFromEnvironmentId = input.requirePromotionFromEnvironmentId?.trim() || null;
    if (requirePromotionFromEnvironmentId) {
      if (requirePromotionFromEnvironmentId === input.environmentId) {
        return { status: 422, body: { ok: false, error: "promotion_environment_same_as_target" } };
      }
      const promotionEnvironment = await repo.environment.findUnique({ where: { id: requirePromotionFromEnvironmentId } });
      if (!promotionEnvironment) return { status: 404, body: { ok: false, error: "promotion_environment_not_found" } };
      if (promotionEnvironment.organizationId !== input.organizationId) {
        return { status: 403, body: { ok: false, error: "cross_org_promotion_environment" } };
      }
    }

    const row = await repo.branchEnvironmentPolicy.create({
      data: {
        organizationId: input.organizationId,
        repositoryId: input.repositoryId,
        environmentId: input.environmentId,
        branchPattern: input.branchPattern.trim(),
        requireReleaseTag: input.requireReleaseTag,
        requireCodeowners: input.requireCodeowners,
        requirePrLink: input.requirePrLink,
        requireChangeTicket: input.requireChangeTicket,
        requirePromotionFromEnvironmentId,
        requireTestsPassing: input.requireTestsPassing === true,
        requireSignedCommits: input.requireSignedCommits === true,
        requireIndependentApprover: input.requireIndependentApprover === true,
        requireHumanReviewForAgentChanges: input.requireHumanReviewForAgentChanges === true,
        requiredCheckNames: normalizeRequiredCheckNames(input.requiredCheckNames),
        priority: input.priority ?? 100,
      },
    });
    return { status: 201, body: { ok: true, data: row } };
  } catch (err) {
    if (isMissingTable(err)) return { status: 503, body: { ok: false, error: "migration_pending" } };
    return { status: 500, body: { ok: false, error: "internal_error" } };
  }
}
