import "server-only";
/**
 * Saves and reads Terraform plan reviews (tfPlanKernel.ts). Saving is not best-effort: CI is told whether V19 kept
 * the plan. Reading is: a failed or missing table read means no plan, so Reach shows no plan node rather than
 * claiming one was clean.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { tfPlanCountsWords, type TfPlanFacts, type TfPlanRecord } from "./tfPlanRules";

/** Plans older than this are removed when a newer one for the same repository is saved. */
export const TF_PLAN_KEEP_DAYS = 90;
/** Plans V19 reads per commit. */
export const TF_PLAN_MAX_PER_COMMIT = 40;

export async function saveTfPlan(caller: { organizationId: string; apiKeyId: string }, facts: TfPlanFacts, digest: string, now = new Date()): Promise<{ id: string; replaced: boolean }> {
  const key = { organizationId: caller.organizationId, repository: facts.repository, commit: facts.commit, root: facts.root, workspace: facts.workspace ?? "", environment: facts.environment ?? "" };
  const existing = await prisma.terraformPlanReview.findUnique({ where: { planScope: key }, select: { id: true } });
  const data = { tool: facts.tool, facts: facts as unknown as object, digest, apiKeyId: caller.apiKeyId };
  const row = existing
    ? await prisma.terraformPlanReview.update({ where: { id: existing.id }, data, select: { id: true } })
    : await prisma.terraformPlanReview.create({ data: { ...key, ...data }, select: { id: true } });
  try {
    await prisma.terraformPlanReview.deleteMany({ where: { organizationId: caller.organizationId, repository: facts.repository, createdAt: { lt: new Date(now.getTime() - TF_PLAN_KEEP_DAYS * 86_400_000) } } });
  } catch { /* best-effort */ }
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: caller.organizationId, kind: "terraform_plan.received", subjectKind: "terraform_plan", subjectId: row.id, actorUserId: null,
      summary: `CI sent a ${facts.tool === "opentofu" ? "OpenTofu" : "Terraform"} plan of ${facts.repository}/${facts.root}${facts.workspace ? ` (${facts.workspace})` : ""}${facts.environment ? ` for ${facts.environment}` : ""} at ${facts.commit.slice(0, 12)}: ${tfPlanCountsWords(facts.counts)}.`,
    });
  } catch { /* best-effort */ }
  return { id: row.id, replaced: Boolean(existing) };
}

/** Every plan CI sent for one repository at one commit; [] when none or unreadable. */
export async function readTfPlans(organizationId: string, repository: string, commit: string): Promise<TfPlanRecord[]> {
  try {
    const rows = await prisma.terraformPlanReview.findMany({
      where: { organizationId, repository, commit: commit.toLowerCase() },
      select: { facts: true, digest: true, updatedAt: true }, orderBy: { updatedAt: "desc" }, take: TF_PLAN_MAX_PER_COMMIT,
    });
    return rows.map((r) => ({ facts: r.facts as unknown as TfPlanFacts, digest: r.digest, receivedAt: r.updatedAt.toISOString() }));
  } catch {
    return [];
  }
}
