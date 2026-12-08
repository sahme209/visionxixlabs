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
import { STATUS_COMPONENTS } from "@/lib/status/statusComponents";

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
  const component = { id: "autonomy_loop", label: STATUS_COMPONENTS.autonomy_loop, informational: true };
  try {
    const since = new Date(Date.now() - DAY_MS);
    const decision = await prisma.autonomyDecisionRationale.findFirst({
      where: { createdAt: { gte: since } },
      select: { id: true },
    });
    return decision
      ? { ...component, verdict: "operational", detail: "An agent recorded a decision in the last 24 hours." }
      : { ...component, verdict: "unknown", detail: "No agent decisions in the last 24 hours. This depends on customer activity, so it is shown for information only." };
  } catch {
    return { ...component, verdict: "unknown", detail: "The agent activity log could not be read just now." };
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
        label: STATUS_COMPONENTS.outbound_channel,
        verdict: "operational",
        detail: "No Slack or Teams messages needed sending in the last 24 hours.",
      };
    }
    const failed = rows.filter((r) => r.outcome === "failed").length;
    const ratio = failed / rows.length;
    if (ratio >= 0.5) {
      return {
        id: "outbound_channel",
        label: STATUS_COMPONENTS.outbound_channel,
        verdict: "down",
        detail: `${failed} of ${rows.length} Slack and Teams messages failed to deliver in the last 24 hours.`,
      };
    }
    if (ratio >= 0.1) {
      return {
        id: "outbound_channel",
        label: STATUS_COMPONENTS.outbound_channel,
        verdict: "degraded",
        detail: `${failed} of ${rows.length} Slack and Teams messages failed to deliver in the last 24 hours.`,
      };
    }
    return {
      id: "outbound_channel",
      label: STATUS_COMPONENTS.outbound_channel,
      verdict: "operational",
      detail: `${rows.length - failed} of ${rows.length} Slack and Teams messages delivered in the last 24 hours.`,
    };
  } catch {
    return { id: "outbound_channel", label: STATUS_COMPONENTS.outbound_channel, verdict: "unknown", detail: "The delivery log could not be read just now." };
  }
}

async function checkBillingPlane(): Promise<StatusComponent> {
  try {
    await prisma.tenantBillingPlan.count();
    return {
      id: "billing_plane",
      label: STATUS_COMPONENTS.billing_plane,
      verdict: "operational",
      detail: "Plans, credits and invoices are reachable.",
    };
  } catch {
    return { id: "billing_plane", label: STATUS_COMPONENTS.billing_plane, verdict: "unknown", detail: "Billing records could not be reached just now." };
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
      label: STATUS_COMPONENTS.cron_self_heal,
      verdict: "operational",
      detail: `All ${CRON_CATALOG.length} background jobs are running normally.`,
    };
  }
  if (totalDown >= CRON_CATALOG.length / 2) {
    return {
      id: "cron_self_heal",
      label: STATUS_COMPONENTS.cron_self_heal,
      verdict: "down",
      detail: `${totalDown} of ${CRON_CATALOG.length} background jobs are paused after repeated errors. They retry on their own.`,
    };
  }
  return {
    id: "cron_self_heal",
    label: STATUS_COMPONENTS.cron_self_heal,
    verdict: "degraded",
    detail: `${totalDown} of ${CRON_CATALOG.length} background jobs ${totalDown === 1 ? "is" : "are"} paused after repeated errors. ${totalDown === 1 ? "It retries" : "They retry"} on ${totalDown === 1 ? "its" : "their"} own.`,
  };
}

function checkAgiSpine(): StatusComponent {
  try {
    const diag = runAgiSelfDiagnostic();
    if (diag.failCount === 0) {
      return {
        id: "agi_spine",
        label: STATUS_COMPONENTS.agi_spine,
        verdict: "operational",
        detail: `All ${diag.totalChecks} runtime self-checks pass.`,
      };
    }
    return {
      id: "agi_spine",
      label: STATUS_COMPONENTS.agi_spine,
      verdict: diag.failCount >= 3 ? "down" : "degraded",
      detail: `${diag.failCount} of ${diag.totalChecks} runtime self-checks ${diag.failCount === 1 ? "is" : "are"} failing.`,
    };
  } catch {
    return { id: "agi_spine", label: STATUS_COMPONENTS.agi_spine, verdict: "unknown", detail: "The runtime self-check could not run just now." };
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
        label: STATUS_COMPONENTS.ai_provider,
        verdict: "degraded",
        detail: "No AI model provider is switched on, so AI requests in workspaces are unavailable for now.",
      };
    }
    return {
      id: "ai_provider",
      label: STATUS_COMPONENTS.ai_provider,
      verdict: "operational",
      detail: `${realConfigured.length === 1 ? "An AI model provider is" : `${realConfigured.length} AI model providers are`} available.`,
    };
  } catch {
    return { id: "ai_provider", label: STATUS_COMPONENTS.ai_provider, verdict: "unknown", detail: "AI model providers could not be checked just now." };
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

const URGENCY: Record<StatusVerdict, number> = { down: 0, degraded: 1, unknown: 2, operational: 3 };

/**
 * Components in the order a visitor needs them: anything down first, then degraded, then not
 * checked, then operational; informational components after the ones that count. Ties keep the
 * page's usual order, so a calm day looks exactly the same as before.
 */
export function componentsByUrgency<T extends Pick<StatusComponent, "verdict" | "informational">>(components: ReadonlyArray<T>): T[] {
  return components
    .map((c, i) => ({ c, i }))
    .sort((a, b) => Number(!!a.c.informational) - Number(!!b.c.informational) || URGENCY[a.c.verdict] - URGENCY[b.c.verdict] || a.i - b.i)
    .map(({ c }) => c);
}

function rollUp(all: StatusComponent[]): StatusVerdict {
  const components = all.filter((c) => !c.informational);
  if (components.some((c) => c.verdict === "down")) return "down";
  if (components.some((c) => c.verdict === "degraded")) return "degraded";
  if (components.every((c) => c.verdict === "operational")) return "operational";
  return "unknown";
}

/**
 * The browser tab title for /status: the same headline the page shows, first, so a tab in the
 * background says what is happening ("Major outage · V19 status") without being opened.
 */
export function statusTabTitle(report: Pick<PublicStatusReport, "overall" | "components">): string {
  return `${statusHeadline(report).title} · V19 status`;
}
