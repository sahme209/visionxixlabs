/**
 * Reads the facts behind an invited member's first screen. Every read is best-effort: what could
 * not be read is null, and memberStart() then says nothing about it rather than guessing.
 */
import "server-only";
import { readProductionApprovers } from "./productionApprovers.server";
import { memberStart, type MemberStart } from "./memberStart";

export async function readMemberStart(input: { organizationId: string; userId: string | null; role: string; setup: { done: number; total: number } | null }): Promise<MemberStart | null> {
  // Owners, admins and roles without a template never need the read.
  if (!memberStart({ role: input.role, canApproveProduction: null, approverGroup: null, ownerName: null, setup: null })) return null;
  const approvers = await readProductionApprovers(input.organizationId).catch(() => null);
  return memberStart({
    role: input.role,
    canApproveProduction: approvers && input.userId ? approvers.pool.includes(input.userId) : null,
    approverGroup: approvers?.groupName ?? null,
    ownerName: approvers?.members.find((m) => m.role === "owner" && m.name !== "A teammate")?.name ?? null,
    setup: input.setup,
  });
}
