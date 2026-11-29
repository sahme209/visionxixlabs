/**
 * Enterprise AI spend and chargeback (pure). Enterprise admins see each linked workspace's AI
 * spend for a month against its budget, and a chargeback breakdown by workspace and by the
 * person who started the AI work. Usage with no person (scheduled or system runs) is shown as
 * "Automated". Amounts are the billed customer cost in cents, as recorded per AI call.
 */
export interface UsageRow { organizationId: string; triggeredBy: string | null; billedCents: number; inputTokens: number; outputTokens: number; calls: number }
export interface WorkspaceBudget { organizationId: string; monthlyLimitCents: number; warningThresholdCents: number | null }

export interface ChargebackLine { organizationId: string; person: string; billedCents: number; inputTokens: number; outputTokens: number; calls: number }
export interface WorkspaceSpend { organizationId: string; billedCents: number; budgetCents: number | null; percentOfBudget: number | null; status: "no_budget" | "ok" | "warning" | "at_limit" }
export interface EnterpriseAiUsage { month: string; totalBilledCents: number; workspaces: WorkspaceSpend[]; lines: ChargebackLine[] }

export const AUTOMATED = "Automated";

/** YYYY-MM, defaulting to the current UTC month; null when malformed or outside the last 24 months. */
export function parseUsageMonth(raw: string | null, now: Date): string | null {
  const current = now.toISOString().slice(0, 7);
  if (raw === null || raw === "") return current;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw) || raw > current) return null;
  const [y, m] = raw.split("-").map(Number);
  const months = (now.getUTCFullYear() - y) * 12 + (now.getUTCMonth() + 1 - m);
  return months <= 24 ? raw : null;
}

export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

export function summarizeEnterpriseAiUsage(input: { month: string; organizationIds: readonly string[]; usage: readonly UsageRow[]; budgets: readonly WorkspaceBudget[]; personLabel: (userId: string) => string | undefined }): EnterpriseAiUsage {
  const linked = new Set(input.organizationIds);
  const byOrg = new Map<string, number>();
  const lines = new Map<string, ChargebackLine>();
  for (const u of input.usage) {
    if (!linked.has(u.organizationId)) continue;
    byOrg.set(u.organizationId, (byOrg.get(u.organizationId) ?? 0) + u.billedCents);
    const person = u.triggeredBy && !u.triggeredBy.startsWith("system:") ? (input.personLabel(u.triggeredBy) ?? u.triggeredBy) : AUTOMATED;
    const key = `${u.organizationId}\u0000${person}`;
    const line = lines.get(key) ?? { organizationId: u.organizationId, person, billedCents: 0, inputTokens: 0, outputTokens: 0, calls: 0 };
    line.billedCents += u.billedCents; line.inputTokens += u.inputTokens; line.outputTokens += u.outputTokens; line.calls += u.calls;
    lines.set(key, line);
  }
  const budgetBy = new Map(input.budgets.map((b) => [b.organizationId, b]));
  const workspaces = input.organizationIds.map((organizationId): WorkspaceSpend => {
    const billedCents = byOrg.get(organizationId) ?? 0;
    const b = budgetBy.get(organizationId);
    if (!b) return { organizationId, billedCents, budgetCents: null, percentOfBudget: null, status: "no_budget" };
    const percent = b.monthlyLimitCents > 0 ? Math.round((billedCents / b.monthlyLimitCents) * 1000) / 10 : 100;
    const status = billedCents >= b.monthlyLimitCents ? "at_limit" : b.warningThresholdCents !== null && billedCents >= b.warningThresholdCents ? "warning" : "ok";
    return { organizationId, billedCents, budgetCents: b.monthlyLimitCents, percentOfBudget: percent, status };
  }).sort((a, b) => b.billedCents - a.billedCents || a.organizationId.localeCompare(b.organizationId));
  return {
    month: input.month,
    totalBilledCents: workspaces.reduce((s, w) => s + w.billedCents, 0),
    workspaces,
    lines: [...lines.values()].sort((a, b) => a.organizationId.localeCompare(b.organizationId) || b.billedCents - a.billedCents || a.person.localeCompare(b.person)),
  };
}

/** Chargeback CSV for finance; cells a spreadsheet would run as a formula are prefixed with an apostrophe. */
export function chargebackCsv(u: EnterpriseAiUsage): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["month", "workspace", "person", "billed_usd", "calls", "input_tokens", "output_tokens"];
  const body = u.lines.map((l) => [u.month, l.organizationId, l.person, (l.billedCents / 100).toFixed(2), l.calls, l.inputTokens, l.outputTokens].map(cell).join(","));
  return [head.join(","), ...body].join("\n") + "\n";
}
