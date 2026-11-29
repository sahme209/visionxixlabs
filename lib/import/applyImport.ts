import "server-only";

import { prisma } from "@/lib/db";
import { buildEnvironmentCreateResponse, type EnvironmentCreateRepo } from "@/lib/releaseops/environmentCreateResponder";
import { importGraceUntil, planImport, planQualifiesForGrace, type ImportPlan, type ImportSource } from "./importPlan";

export interface ApplyImportResult {
  plan: ImportPlan;
  created: string[];
  existing: string[];
  failed: string[];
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
  const created: string[] = [], existing: string[] = [], failed: string[] = [];
  for (const [i, env] of plan.environments.entries()) {
    const res = await buildEnvironmentCreateResponse(prisma as unknown as EnvironmentCreateRepo, {
      organizationId: input.organizationId, slug: env.slug, name: env.name, tier: env.tier, displayOrder: i,
    });
    if (res.body.ok) (res.body.data.created ? created : existing).push(env.slug);
    else failed.push(env.slug);
  }
  await prisma.platformImport.create({
    data: {
      organizationId: input.organizationId, source: plan.source, name: plan.name, plan: plan as unknown as object,
      qualifiesForGrace: planQualifiesForGrace(plan), createdBy: input.actorId,
    },
  });
  const graceUntil = importGraceUntil(await readFirstImportAt(input.organizationId));
  return { plan, created, existing, failed, graceUntil: graceUntil?.toISOString() ?? null };
}
