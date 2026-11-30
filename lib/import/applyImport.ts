import "server-only";

import { prisma } from "@/lib/db";
import { buildEnvironmentCreateResponse, type EnvironmentCreateRepo } from "@/lib/releaseops/environmentCreateResponder";
import { setEnvironmentApprovals } from "@/lib/releaseops/setEnvironmentApprovals";
import { importGraceUntil, planImport, planQualifiesForGrace, type ImportPlan, type ImportSource } from "./importPlan";

export interface ApplyImportResult {
  plan: ImportPlan;
  created: string[];
  existing: string[];
  failed: string[];
  /** Newly created environments that got an approval rule (as many approvers as the source asked for, up to 5). */
  approvalsSet: string[];
  /** Created environments whose approval rule could not be saved: they have NO approval yet. */
  approvalsFailed: string[];
  /** Production services are not charged before this date because of an import. */
  graceUntil: string | null;
}

/** Earliest qualifying import for a workspace, or null. */
export async function readFirstImportAt(organizationId: string): Promise<Date | null> {
  const first = await prisma.platformImport.findFirst({
    where: { organizationId, qualifiesForGrace: true }, orderBy: { createdAt: "asc" }, select: { createdAt: true },
  });
  return first?.createdAt ?? null;
}

/**
 * Create the environments an import plan lists (existing ones are left as they are) and
 * record the import. The workspace's first import that deploys somewhere starts its
 * 6-month period without production service charges.
 */
export async function applyImport(input: { organizationId: string; actorId: string; source: ImportSource; text: string }): Promise<ApplyImportResult> {
  const plan = planImport(input.source, input.text);
  const created: string[] = [], existing: string[] = [], failed: string[] = [], approvalsSet: string[] = [], approvalsFailed: string[] = [];
  for (const [i, env] of plan.environments.entries()) {
    const res = await buildEnvironmentCreateResponse(prisma as unknown as EnvironmentCreateRepo, {
      organizationId: input.organizationId, slug: env.slug, name: env.name, tier: env.tier, displayOrder: i,
    });
    if (!res.body.ok) { failed.push(env.slug); continue; }
    if (!res.body.data.created) { existing.push(env.slug); continue; }
    created.push(env.slug);
    // Carry an approval over only onto environments this import created; existing ones keep their rules.
    if (env.requiresApproval) {
      try {
        await setEnvironmentApprovals(prisma, { organizationId: input.organizationId, environmentId: res.body.data.id, level: Math.min(5, Math.max(1, env.approvalsRequired ?? 1)) as 1 | 2 | 3 | 4 | 5, actorId: input.actorId });
        approvalsSet.push(env.slug);
      } catch { approvalsFailed.push(env.slug); /* reported, never silent: the environment has no approval yet */ }
    }
  }
  await prisma.platformImport.create({
    data: {
      organizationId: input.organizationId, source: plan.source, name: plan.name, plan: plan as unknown as object,
      qualifiesForGrace: planQualifiesForGrace(plan), createdBy: input.actorId,
    },
  });
  const graceUntil = importGraceUntil(await readFirstImportAt(input.organizationId));
  return { plan, created, existing, failed, approvalsSet, approvalsFailed, graceUntil: graceUntil?.toISOString() ?? null };
}
