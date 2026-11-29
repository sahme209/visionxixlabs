/**
 * PUT /api/desktop/enterprise/[id]/workspaces/[organizationId]/ai-budget
 * { expectedRevision, budget: { monthlyLimitCents, warningThresholdCents } | null }
 * An enterprise owner or admin sets (or removes) a linked workspace's monthly AI budget.
 * The same budget a workspace owner sets in Usage & billing; the change is audited on that workspace.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { resolveCorrelationId } from "@/lib/api";
import { prisma } from "@/lib/db";
import type { CorrelationId } from "@/lib/domain/ids";
import { saveWorkspaceBudgetSettings } from "@/lib/billing/workspaceAIUsageBudgetSettings";
import { workspaceAIUsageBudgetsEnabled } from "@/lib/billing/workspaceAIUsageBudget";
import { enterpriseSession, unauthorized } from "@/lib/enterprise/enterpriseRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const cents = z.number().int().min(0).max(2_147_483_647);
const body = z.strictObject({
  expectedRevision: z.string().datetime({ precision: 3 }).nullable(),
  budget: z.strictObject({ monthlyLimitCents: cents, warningThresholdCents: cents.min(1).nullable() })
    .refine((b) => b.warningThresholdCents === null || b.warningThresholdCents <= b.monthlyLimitCents).nullable(),
});
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string; organizationId: string }> }) {
  const s = await enterpriseSession(request, "PUT /api/desktop/enterprise/[id]/workspaces/[organizationId]/ai-budget");
  if (!s) return unauthorized();
  if (!workspaceAIUsageBudgetsEnabled()) return fail("workspace_ai_budget_unavailable", 503);
  const { id, organizationId } = await params;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("workspace_budget_invalid", 400);
  try {
    const result = await prisma.$transaction((tx) => saveWorkspaceBudgetSettings(tx, { organizationId, userId: s.userId },
      { ...parsed.data, correlationId: resolveCorrelationId(request.headers) as CorrelationId, viaEnterpriseId: id }), { isolationLevel: "Serializable" });
    if (result.kind === "forbidden") return fail("enterprise_admin_required", 403);
    if (result.kind === "conflict") return fail("workspace_budget_changed", 409);
    return NextResponse.json({ ok: true, data: result.data }, { headers: noStore });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2034") return fail("workspace_budget_changed", 409);
    return fail("workspace_ai_budget_unavailable", 503);
  }
}
