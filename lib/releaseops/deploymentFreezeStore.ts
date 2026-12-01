/**
 * Applies a workspace deployment freeze, or ends one early, against stored environments. Shared by the
 * cockpit route (owners and admins) and the API route (keys with freeze:start, start only). Each
 * environment is written compare-and-set on updatedAt inside one transaction: all or nothing.
 */
import "server-only";
import { Prisma } from "@/lib/prismaClient";
import { prisma } from "@/lib/db";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { addFreeze, endFreezeEarly } from "./deploymentFreeze";
import { parseChangeWindowRule } from "./environmentChangeWindow";
import { selectorMatches } from "./variableSets";

/** A freeze covers every matching environment or none: above this many it refuses instead of freezing some. */
export const MAX_FREEZE_ENVIRONMENTS = 2000;
type Row = { id: string; name: string; tier: string; tags?: string[]; changeWindowRuleJson: unknown; updatedAt: Date };
/**
 * longFreezeEndAllowed: false means this caller may end only short freezes (24 hours or less, like an
 * incident freeze); ending a longer one, such as a peak-season freeze, needs an owner.
 */
export type FreezeRequest =
  | { action: "start"; scope: "production" | "all" | "selector"; hours: number; reason: string; selector?: string; startsAt?: Date }
  | { action: "end"; reason: string; longFreezeEndAllowed?: boolean };
export const LONG_FREEZE_HOURS = 24;
export type FreezeOutcome =
  | { ok: true; environments: string[]; skipped: string[]; endsAt: string | null; startsAt?: string }
  | { ok: false; error: "governance_configuration_mutation_unavailable" | "no_environments_to_freeze" | "no_matching_freeze" | "environments_changed" | "too_many_environments" | "owner_required_to_end_long_freeze"; skipped?: string[] };

export async function applyDeploymentFreeze(organizationId: string, request: FreezeRequest, now = new Date()): Promise<FreezeOutcome> {
  if (!await workspaceUnenrolled(organizationId)) return { ok: false, error: "governance_configuration_mutation_unavailable" };
  // Concurrent freezes (an incident hook and a person at once) touch the same rows; retry on a lost race
  // rather than dropping the second freeze.
  for (let attempt = 0; ; attempt++) {
    const out = await applyOnce(organizationId, request, now);
    if (out.ok || out.error !== "environments_changed" || attempt >= 4) return out;
  }
}

async function applyOnce(organizationId: string, request: FreezeRequest, now: Date): Promise<FreezeOutcome> {
  const all = await prisma.environment.findMany({ where: { organizationId, ...(request.action === "start" && request.scope === "production" ? { tier: "prod" as never } : {}) }, orderBy: { id: "asc" }, take: MAX_FREEZE_ENVIRONMENTS + 1, select: { id: true, name: true, tier: true, tags: true, changeWindowRuleJson: true, updatedAt: true } }) as unknown as Row[];
  if (all.length > MAX_FREEZE_ENVIRONMENTS) return { ok: false, error: "too_many_environments" };
  // A selector such as "tenant:* region:us" freezes only environments whose tags match.
  const rows = request.action === "start" && request.scope === "selector" ? all.filter((r) => selectorMatches(r.tags ?? [], request.selector ?? "")) : all;
  if (request.action === "end" && request.longFreezeEndAllowed === false) {
    const t = now.getTime();
    const long = rows.some((row) => {
      const parsed = parseChangeWindowRule(row.changeWindowRuleJson);
      return parsed.kind === "rule" && parsed.rule.freezes.some((f) => f.reason === request.reason && Date.parse(f.endUtc) > t && Date.parse(f.endUtc) - Date.parse(f.startUtc) > LONG_FREEZE_HOURS * 3_600_000);
    });
    if (long) return { ok: false, error: "owner_required_to_end_long_freeze" };
  }
  // A scheduled freeze (a peak season, say) starts later; otherwise it starts now.
  const startsAt = request.action === "start" && request.startsAt && request.startsAt > now ? request.startsAt : now;
  const endsAt = request.action === "start" ? new Date(startsAt.getTime() + request.hours * 3_600_000).toISOString() : null;
  const writes: Array<{ row: Row; rule: unknown }> = []; const skipped: string[] = [];
  for (const row of rows) {
    if (request.action === "start") {
      const r = addFreeze(row.changeWindowRuleJson, { startUtc: startsAt.toISOString(), endUtc: endsAt!, reason: request.reason, ...(request.scope === "selector" && request.selector ? { selector: request.selector } : {}) }, now);
      if (r.ok) writes.push({ row, rule: r.rule }); else skipped.push(`${row.name}: ${r.error === "rule_unreadable" ? "its change window cannot be read, so deployments there are already refused" : "it already has 50 active or upcoming freezes"}`);
    } else {
      const r = endFreezeEarly(row.changeWindowRuleJson, request.reason, now);
      if (r.ok && r.ended > 0) writes.push({ row, rule: r.rule });
    }
  }
  if (!writes.length) return { ok: false, error: request.action === "start" ? "no_environments_to_freeze" : "no_matching_freeze", skipped };
  try {
    await prisma.$transaction(async (tx) => {
      for (const w of writes) {
        const res = await tx.environment.updateMany({ where: { id: w.row.id, organizationId, updatedAt: w.row.updatedAt }, data: { changeWindowRuleJson: w.rule === null ? Prisma.DbNull : (w.rule as Prisma.InputJsonValue) } });
        if (res.count !== 1) throw new Error("environments_changed");
      }
    });
  } catch (err) {
    if ((err as Error).message === "environments_changed") return { ok: false, error: "environments_changed" };
    throw err;
  }
  const names = writes.map((w) => w.row.name);
  try {
    await dispatchWebhookEvent({ organizationId, eventKind: request.action === "start" ? "deployment.freeze_started" : "deployment.freeze_ended", data: { reason: request.reason, environments: names, ...(request.action === "start" ? { scope: request.scope, ...(request.selector ? { selector: request.selector } : {}), startsAt: startsAt.toISOString(), endsAt } : {}) }, fireImmediately: true });
  } catch { /* best-effort: a webhook outage never undoes the freeze */ }
  return { ok: true, environments: names, skipped, endsAt, ...(request.action === "start" ? { startsAt: startsAt.toISOString() } : {}) };
}
