import "server-only";
/**
 * V19 Watch deeper rules, stored. Headers are sealed with V19 Secrets encryption (the workspace's own key when set),
 * bound to the workspace and the check, and only their names are ever read back for display.
 */
import { prisma } from "@/lib/db";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import { NO_RULES, type CheckHeader, type CheckRules } from "./watchCheckRules";

export interface StoredRules { rules: CheckRules; headerNames: string[]; headersSealed: string | null; certExpiresAt: Date | null }

const context = (organizationId: string, checkId: string) => `watch_check_headers:${organizationId}:${checkId}`;
const missingTable = (e: unknown) => (e as { code?: string })?.code === "P2021";

/**
 * Rules for these checks. A table that isn't installed yet means no rules; any other failure is null, so the
 * caller doesn't run a check without rules it may have.
 */
export async function readRules(checkIds: readonly string[]): Promise<Map<string, StoredRules> | null> {
  if (!checkIds.length) return new Map();
  try {
    const rows = await prisma.watchCheckRule.findMany({ where: { checkId: { in: [...checkIds] } } });
    return new Map(rows.map((r) => [r.checkId, { rules: { maxLatencyMs: r.maxLatencyMs, mustNotContain: r.mustNotContain, jsonPath: r.jsonPath, jsonExpect: r.jsonExpect, certMinDays: r.certMinDays }, headerNames: r.headerNames, headersSealed: r.headersSealed, certExpiresAt: r.certExpiresAt }]));
  } catch (e) { return missingTable(e) ? new Map() : null; }
}

export function rulesOf(stored: StoredRules | undefined): CheckRules { return stored?.rules ?? NO_RULES; }

/** The headers to send, or "unreadable" when sealed headers can't be opened (the run is recorded as failed, not sent bare). */
export async function openHeaders(organizationId: string, checkId: string, stored: StoredRules | undefined): Promise<CheckHeader[] | "unreadable"> {
  if (!stored?.headersSealed) return [];
  try {
    const parsed = JSON.parse(await decryptSecretValue(organizationId, stored.headersSealed, context(organizationId, checkId))) as CheckHeader[];
    return Array.isArray(parsed) ? parsed : "unreadable";
  } catch { return "unreadable"; }
}

/** Save rules. headers undefined keeps the saved ones; [] removes them. */
export async function saveRules(organizationId: string, checkId: string, rules: CheckRules, headers: CheckHeader[] | undefined): Promise<void> {
  const data: { maxLatencyMs: number | null; mustNotContain: string | null; jsonPath: string | null; jsonExpect: string | null; certMinDays: number | null; headersSealed?: string | null; headerNames?: string[] } = { ...rules };
  if (headers !== undefined) {
    data.headersSealed = headers.length ? await encryptSecretValue(organizationId, JSON.stringify(headers), context(organizationId, checkId)) : null;
    data.headerNames = headers.map((h) => h.name);
  }
  await prisma.watchCheckRule.upsert({ where: { checkId }, create: { checkId, organizationId, ...data }, update: data });
}

/** Keeps when the certificate expires, for the board. Best-effort. */
export async function recordCert(organizationId: string, checkId: string, validTo: Date | null | undefined): Promise<void> {
  if (!validTo) return;
  try { await prisma.watchCheckRule.upsert({ where: { checkId }, create: { checkId, organizationId, certExpiresAt: validTo }, update: { certExpiresAt: validTo } }); } catch { /* best-effort */ }
}
