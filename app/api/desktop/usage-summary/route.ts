/**
 * GET /api/desktop/usage-summary
 *
 * Live month-to-date AI usage for the desktop Plan & Usage section —
 * invocation count, token totals, and cost. Any paired session may
 * read its own workspace's usage; no admin gate needed since this is
 * read-only self-reporting, same posture as /api/desktop/billing.
 */

import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { buildUsageSummaryResponse, type UsageSummaryRepo } from "@/lib/billing/usageSummaryResponder";
import { readBillingPlanWithAvailability } from "@/lib/billing/tenantBillingStore";
import { readCurrentAIAllowance } from "@/lib/billing/currentAIAllowance";
import type { DesktopBillingSnapshot, DesktopServiceUsage } from "@/lib/desktop/desktopBillingSummary";
import { readProductionServiceUsage } from "@/lib/billing/productionServiceUsage";
import { serviceSavingsCents } from "@/lib/billing/servicePricing";
import { readDesktopStatementExtras } from "@/lib/billing/desktopStatementRead";

import { workspaceAIUsageBudgetsEnabled } from "@/lib/billing/workspaceAIUsageBudget";
import { readWorkspaceBudgetSettings } from "@/lib/billing/workspaceAIUsageBudgetSettings";

export const dynamic = "force-dynamic";

/**
 * One clear plan label. A workspace with no subscription is on Free (the 14-day trial is retired), which
 * the billing store records as tier "trial" with status "no_plan". Report it as "Free", the same name the
 * cockpit and the Plans page use, so nobody wonders what happens on day 15.
 */
function desktopPlanLabel(plan: { tier: string; status: string; spec: { label: string }; pricingPlan?: { displayName: string } | null }): { label: string; status: string } {
  if (plan.tier === "trial" && (plan.status === "no_plan" || plan.status === "trialing")) return { label: "Free", status: "free" };
  return { label: plan.pricingPlan?.displayName ?? plan.spec.label, status: plan.status };
}
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "GET /api/desktop/usage-summary",
    allowApiKey: false,
  });
  if (!session) {
    return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  }
  const organizationId = String(session.organizationId);
  const canManageBilling = session.role === "owner" || session.role === "admin";
  const budgetRead = canManageBilling && workspaceAIUsageBudgetsEnabled()
    ? prisma.$transaction(
      tx => readWorkspaceBudgetSettings(tx, { organizationId, userId: session.userId }),
      { isolationLevel: "Serializable" },
    ).catch(() => null)
    : undefined;
  const now = new Date();
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const [usage, billing, allowance, budgetResult, services, members, extras] = await Promise.all([
    buildUsageSummaryResponse(prisma as unknown as UsageSummaryRepo, organizationId),
    readBillingPlanWithAvailability(organizationId).catch(() => null),
    readCurrentAIAllowance(prisma, organizationId).catch(() => ({ available: false } as const)),
    budgetRead,
    // Same reads as the cockpit's Usage & billing page; a failed read is "unavailable", never zero.
    Promise.resolve().then(() => readProductionServiceUsage(organizationId, month)).catch(() => null),
    Promise.resolve().then(() => prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null } } })).catch(() => null),
    // What "This month so far" and "Add credit" need beyond the figures above; optional by design.
    readDesktopStatementExtras(organizationId, { canManageBilling, now }).catch(() => undefined),
  ]);
  const productionServices: DesktopServiceUsage = services
    ? { available: true, services: services.services, freeServices: services.freeServices, listCents: services.listCents, chargedCents: services.chargedCents, reason: services.reason }
    : { available: false };
  const headers = { "cache-control": "no-store" };
  if (!usage.body.ok) return NextResponse.json(usage.body, { status: usage.status, headers });
  const plan = billing?.plan;
  const budget = budgetResult?.kind === "ok" ? budgetResult.data.budget : null;
  const billingSnapshot: DesktopBillingSnapshot = {
    version: 1,
    canManageBilling,
    ...(budgetRead && { budget: budgetResult?.kind === "ok"
      ? { available: true, limit: budget && {
        monthlyLimitCents: budget.monthlyLimitCents,
        remainingCents: budget.remainingCents,
        warningReached: budget.warningReached,
      } }
      : { available: false } }),
    plan: billing?.available && plan && plan.pricingPlanAvailable !== false ? {
      available: true,
      ...desktopPlanLabel(plan),
      hasCustomer: Boolean(plan.stripeCustomerId),
      ...(plan.publicPlanId ? { publicPlanId: plan.publicPlanId } : {}),
    } : { available: false },
    allowance,
  };
  const statement = extras ? { ...extras, savingsCents: services ? serviceSavingsCents(services) : 0 } : undefined;
  return NextResponse.json({ ok: true, data: { ...usage.body.data, members, productionServices, billingSnapshot, ...(statement ? { statement } : {}) } }, {
    status: usage.status, headers,
  });
}
