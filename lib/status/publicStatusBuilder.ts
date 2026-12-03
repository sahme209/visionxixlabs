/**
 * Public status report builder.
 *
 * Produces a tenant-agnostic snapshot suitable for an unauthenticated
 * /status page. Components summarize durable records, in-memory cron
 * health and the AGI self-diagnostic. Decision records do not establish
 * whether the autonomy scheduler ticked.
 *
 * Hard rules:
 *   - Pure aggregation; no secrets in the response.
 *   - Per-component verdict ladder: operational | degraded | down.
 *   - DB failure on any component → that component returns 'unknown',
 *     not 'down'. We avoid false-alarming on transient DB blips.
 */

import "server-only";

import { prisma } from "@/lib/db";
import { CRON_CATALOG } from "@/lib/autonomy/cronHealthCatalog";
import { readCronHealth } from "@/lib/autonomy/cronHealthTracker";
import { runAgiSelfDiagnostic } from "@/lib/autonomy/agiSelfDiagnostic";
import { getAIProviderManager } from "@/lib/ai/AIProviderManager";

export type StatusVerdict = "operational" | "degraded" | "down" | "unknown";

export interface StatusComponent {
  id: string;
  label: string;
  verdict: StatusVerdict;
  detail: string;
  /** Shown for transparency but left out of the overall verdict (activity, not availability). */
  informational?: boolean;
}

export interface PublicStatusReport {
  generatedAt: string;
  overall: StatusVerdict;
  components: StatusComponent[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function buildPublicStatus(): Promise<PublicStatusReport> {
  const components: StatusComponent[] = [];

  components.push(await checkAutonomyLoop());
  components.push(await checkOutboundChannel());
  components.push(await checkBillingPlane());
  components.push(checkCronSelfHeal());
  components.push(checkAgiSpine());
  components.push(checkAiProvider());

  const overall = rollUp(components);

  return {
    generatedAt: new Date().toISOString(),
    overall,
    components,
  };
}

async function checkAutonomyLoop(): Promise<StatusComponent> {
  // Whether agents recorded a decision recently depends on customer activity, not on whether the
  // service is up, so it is shown but does not decide the overall status.
  const component = { id: "autonomy_loop", label: "Agent decision records", informational: true };
  try {
    const since = new Date(Date.now() - DAY_MS);
    const decision = await prisma.autonomyDecisionRationale.findFirst({
      where: { createdAt: { gte: since } },
      select: { id: true },
    });
    return decision
      ? { ...component, verdict: "operational", detail: "A decision was recorded in the last 24 hours." }
      : { ...component, verdict: "unknown", detail: "No decision was recorded in the last 24 hours. Scheduler health is unverified." };
  } catch {
    return { ...component, verdict: "unknown", detail: "Could not query rationale store." };
  }
}

async function checkOutboundChannel(): Promise<StatusComponent> {
  try {
    const since = new Date(Date.now() - DAY_MS);
    const rows = await prisma.outboundNotificationRecord.findMany({
      where: { createdAt: { gte: since } },
      select: { outcome: true },
      take: 1000,
    });
    if (rows.length === 0) {
      return {
        id: "outbound_channel",
        label: "Outbound notifications (Slack/Teams)",
        verdict: "operational",
        detail: "No send attempts in the last 24h — nothing to flag.",
      };
    }
    const failed = rows.filter((r) => r.outcome === "failed").length;
    const ratio = failed / rows.length;
    if (ratio >= 0.5) {
      return {
        id: "outbound_channel",
        label: "Outbound notifications (Slack/Teams)",
        verdict: "down",
        detail: `${failed}/${rows.length} sends failed in the last 24h.`,
      };
    }
    if (ratio >= 0.1) {
      return {
        id: "outbound_channel",
        label: "Outbound notifications (Slack/Teams)",
        verdict: "degraded",
        detail: `${failed}/${rows.length} sends failed in the last 24h.`,
      };
    }
    return {
      id: "outbound_channel",
      label: "Outbound notifications (Slack/Teams)",
      verdict: "operational",
      detail: `${rows.length - failed}/${rows.length} sends succeeded in the last 24h.`,
    };
  } catch {
    return { id: "outbound_channel", label: "Outbound notifications (Slack/Teams)", verdict: "unknown", detail: "Could not query notification record store." };
  }
}

async function checkBillingPlane(): Promise<StatusComponent> {
  try {
    await prisma.tenantBillingPlan.count();
    return {
      id: "billing_plane",
      label: "Billing",
      verdict: "operational",
      detail: "Billing tables reachable.",
    };
  } catch {
    return { id: "billing_plane", label: "Billing", verdict: "unknown", detail: "Billing-plan store unreachable." };
  }
}

function checkCronSelfHeal(): StatusComponent {
  let totalDown = 0;
  for (const cron of CRON_CATALOG) {
    const h = readCronHealth({ cronName: cron.id });
    if (h.consecutiveFailures >= 3) totalDown++;
  }
  if (totalDown === 0) {
    return {
      id: "cron_self_heal",
      label: "Scheduled jobs",
      verdict: "operational",
      detail: `${CRON_CATALOG.length} cron(s) tracked. No self-heal skip in effect.`,
    };
  }
  if (totalDown >= CRON_CATALOG.length / 2) {
    return {
      id: "cron_self_heal",
      label: "Scheduled jobs",
      verdict: "down",
      detail: `${totalDown} cron(s) are self-heal skipping (last 3 ticks errored).`,
    };
  }
  return {
    id: "cron_self_heal",
    label: "Scheduled jobs",
    verdict: "degraded",
    detail: `${totalDown} of ${CRON_CATALOG.length} cron(s) currently skipping due to consecutive errors.`,
  };
}

function checkAgiSpine(): StatusComponent {
  try {
    const diag = runAgiSelfDiagnostic();
    if (diag.failCount === 0) {
      return {
        id: "agi_spine",
        label: "Agent runtime self-check",
        verdict: "operational",
        detail: `${diag.passCount}/${diag.totalChecks} self-diagnostic checks pass.`,
      };
    }
    return {
      id: "agi_spine",
      label: "Agent runtime self-check",
      verdict: diag.failCount >= 3 ? "down" : "degraded",
      detail: `${diag.failCount} of ${diag.totalChecks} self-diagnostic checks failing.`,
    };
  } catch {
    return { id: "agi_spine", label: "Agent runtime self-check", verdict: "unknown", detail: "Self-diagnostic threw." };
  }
}

function checkAiProvider(): StatusComponent {
  try {
    const mgr = getAIProviderManager();
    const status = mgr.status();
    const realConfigured = status.filter((s) => s.configured && s.provider !== "mock");
    if (realConfigured.length === 0) {
      return {
        id: "ai_provider",
        label: "AI provider routing",
        verdict: "degraded",
        detail: "No real AI provider is configured. Workspace AI requests remain unavailable until the service enables an approved provider.",
      };
    }
    return {
      id: "ai_provider",
      label: "AI provider routing",
      verdict: "operational",
      detail: `${realConfigured.length === 1 ? "An AI provider is" : `${realConfigured.length} AI providers are`} configured.`,
    };
  } catch {
    return { id: "ai_provider", label: "AI provider routing", verdict: "unknown", detail: "AI provider manager threw on init." };
  }
}

/**
 * The headline and note the status page shows. "All systems operational" only when every
 * component on the page reads operational; when the overall verdict is operational but an
 * informational component reads unknown, say so rather than claim everything is fine.
 */
export function statusHeadline(report: Pick<PublicStatusReport, "overall" | "components">): { title: string; note?: string } {
  const titles: Record<StatusVerdict, string> = { operational: "All systems operational", degraded: "Partial degradation", down: "Major outage", unknown: "Status unknown" };
  if (report.overall !== "operational") {
    const unknown = report.components.filter((c) => !c.informational && c.verdict === "unknown").length;
    return report.overall === "unknown" && unknown > 0
      ? { title: titles.unknown, note: `${unknown} ${unknown === 1 ? "check" : "checks"} could not be completed, so V19 can't confirm every service is up.` }
      : { title: titles[report.overall] };
  }
  const unverified = report.components.filter((c) => c.verdict !== "operational");
  if (!unverified.length) return { title: titles.operational };
  const names = unverified.map((c) => c.label).join(", ");
  return { title: "Services operational", note: `${names} ${unverified.length === 1 ? "has" : "have"} no recent data. ${unverified.length === 1 ? "It doesn't" : "They don't"} count toward overall status.` };
}

function rollUp(all: StatusComponent[]): StatusVerdict {
  const components = all.filter((c) => !c.informational);
  if (components.some((c) => c.verdict === "down")) return "down";
  if (components.some((c) => c.verdict === "degraded")) return "degraded";
  if (components.every((c) => c.verdict === "operational")) return "operational";
  return "unknown";
}
