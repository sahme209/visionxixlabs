import { AutomationLog } from "@/components/founder/AutomationLog";
import { prisma } from "@/lib/db";
import { automationSummary } from "@/lib/founder/automationLog";

export const dynamic = "force-dynamic";

/** What V19 did on its own. The layout has already checked that the viewer is the founder. */
export default async function FounderAutomationPage() {
  const now = new Date();
  const summary = await prisma.auditLog
    .findMany({ where: { actor: "system", createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } }, orderBy: { createdAt: "desc" }, take: 5_000, select: { action: true, createdAt: true, metadata: true } })
    .then((rows) => automationSummary(rows.map((r) => ({ action: r.action, createdAt: r.createdAt.toISOString(), metadata: r.metadata })), now))
    .catch(() => null);
  return <AutomationLog summary={summary} />;
}
