import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { readDesktopCommercialAccess } from "@/lib/desktop/desktopCommercialAccess";
import { hasDesktopCapability, type DesktopWorkspaceRole } from "@/lib/desktop/desktopAuthorization";
import { BATCH_DESCRIPTORS, BATCH_PROVIDERS } from "@/lib/integrations/batch/batchProviders";
import { readBatchEvidence } from "@/lib/integrations/batch/batchEvidence";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const roles: readonly string[] = ["owner", "admin", "operator", "security_reviewer", "finance_viewer", "read_only"];
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

/**
 * Browser view of the workspace's batch schedulers: which are connected, whether
 * actions are allowed, and the recent action record. Read only: connecting and
 * running jobs stay in the paired desktop app, which holds execution authority.
 */
export async function GET() {
  try {
    const context = await currentContext();
    if (!context.isAuthenticated || !context.organizationId || !context.userId) return reply({ ok: false, error: "Sign in to view batch schedulers." }, 401);
    const role = context.roles.find((value) => roles.includes(value)) as DesktopWorkspaceRole | undefined;
    if (!hasDesktopCapability(role, "workspace:read")) return reply({ ok: false, error: "A current workspace membership is required." }, 403);
    const organizationId = String(context.organizationId);
    if (!(await readDesktopCommercialAccess(organizationId)).allowed) return reply({ ok: false, error: "Workspace access must be verified first." }, 403);
    const [rows, entries] = await Promise.all([
      prisma.tenantIntegrationConnection.findMany({ where: { organizationId, provider: { in: [...BATCH_PROVIDERS] } }, select: { provider: true, status: true, scopesJson: true, lastValidatedAt: true } }),
      readBatchEvidence(prisma, organizationId),
    ]);
    const schedulers = BATCH_PROVIDERS.map((provider) => {
      const row = rows.find((item) => item.provider === provider);
      const meta = row?.scopesJson && typeof row.scopesJson === "object" && !Array.isArray(row.scopesJson) ? row.scopesJson as Record<string, unknown> : {};
      return { provider, label: BATCH_DESCRIPTORS[provider].label, status: row?.status ?? "not_connected", actionsEnabled: meta.actionsEnabled === true, pageOnFailure: meta.pageOnFailure === true, lastValidatedAt: row?.lastValidatedAt?.toISOString() ?? null };
    });
    return reply({ ok: true, data: { schedulers, entries } });
  } catch {
    return reply({ ok: false, error: "Batch scheduler information could not be read." }, 503);
  }
}
