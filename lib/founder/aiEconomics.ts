/**
 * AI economics for the founder (pure): what AI costs V19, what customers are charged for it, and
 * the margin, by model and by workspace, the last 30 days against the 30 before. Read-only input
 * from UsageEvent rows; nothing here contacts a customer or changes a price.
 */
import { marginPct } from "./business";

export interface AiEvent { org: string; model: string | null; at: string; costCents: number; billedCents: number; status: string; tokens: number }

export interface AiPeriod { calls: number; costCents: number; billedCents: number; marginPct: number | null; workspaces: number }
export interface AiModelRow { model: string; calls: number; costCents: number; billedCents: number; marginPct: number | null; costShare: number; centsPer1kTokens: number | null }
export interface AiWorkspaceRow { org: string; calls: number; costCents: number; billedCents: number; marginPct: number | null; lossCents: number }
export interface AiEconomics {
  last30: AiPeriod; prev30: AiPeriod;
  daily: Array<{ day: string; costCents: number; billedCents: number }>;
  byModel: AiModelRow[];
  topSpenders: AiWorkspaceRow[];
  losing: AiWorkspaceRow[];
  unsettled: { calls: number; costCents: number; failed: number };
}

const DAY = 86_400_000;
const UNSETTLED = new Set(["pending", "failed"]);

function period(rows: AiEvent[]): AiPeriod {
  const costCents = rows.reduce((t, r) => t + r.costCents, 0), billedCents = rows.reduce((t, r) => t + r.billedCents, 0);
  return { calls: rows.length, costCents, billedCents, marginPct: marginPct(billedCents, costCents), workspaces: new Set(rows.map((r) => r.org)).size };
}

function byOrg(rows: AiEvent[]): AiWorkspaceRow[] {
  const m = new Map<string, { calls: number; costCents: number; billedCents: number }>();
  for (const r of rows) {
    const o = m.get(r.org) ?? { calls: 0, costCents: 0, billedCents: 0 };
    o.calls += 1; o.costCents += r.costCents; o.billedCents += r.billedCents; m.set(r.org, o);
  }
  return [...m].map(([org, o]) => ({ org, ...o, marginPct: marginPct(o.billedCents, o.costCents), lossCents: Math.max(0, o.costCents - o.billedCents) }));
}

export function aiEconomics(events: AiEvent[], now: Date): AiEconomics {
  const t = now.getTime();
  const age = (r: AiEvent) => t - Date.parse(r.at);
  const last = events.filter((r) => age(r) >= 0 && age(r) < 30 * DAY);
  const prev = events.filter((r) => age(r) >= 30 * DAY && age(r) < 60 * DAY);

  const daily = Array.from({ length: 30 }, (_, i) => ({ day: new Date(t - (29 - i) * DAY).toISOString().slice(0, 10), costCents: 0, billedCents: 0 }));
  const index = new Map(daily.map((d, i) => [d.day, i]));
  for (const r of last) { const i = index.get(r.at.slice(0, 10)); if (i !== undefined) { daily[i].costCents += r.costCents; daily[i].billedCents += r.billedCents; } }

  const totalCost = last.reduce((s, r) => s + r.costCents, 0);
  const models = new Map<string, { calls: number; costCents: number; billedCents: number; tokens: number }>();
  for (const r of last) {
    const k = r.model ?? "unrecorded";
    const o = models.get(k) ?? { calls: 0, costCents: 0, billedCents: 0, tokens: 0 };
    o.calls += 1; o.costCents += r.costCents; o.billedCents += r.billedCents; o.tokens += r.tokens; models.set(k, o);
  }
  const byModel = [...models].map(([model, o]) => ({
    model, calls: o.calls, costCents: o.costCents, billedCents: o.billedCents, marginPct: marginPct(o.billedCents, o.costCents),
    costShare: totalCost > 0 ? Math.round((o.costCents / totalCost) * 1000) / 1000 : 0,
    centsPer1kTokens: o.tokens > 0 ? Math.round((o.costCents / o.tokens) * 1000 * 100) / 100 : null,
  })).sort((a, b) => b.costCents - a.costCents || b.calls - a.calls || a.model.localeCompare(b.model)).slice(0, 12);

  const orgs = byOrg(last);
  const unsettledRows = last.filter((r) => UNSETTLED.has(r.status));
  return {
    last30: period(last), prev30: period(prev), daily, byModel,
    topSpenders: [...orgs].sort((a, b) => b.billedCents - a.billedCents || b.calls - a.calls || a.org.localeCompare(b.org)).slice(0, 10),
    losing: orgs.filter((o) => o.lossCents > 0).sort((a, b) => b.lossCents - a.lossCents || a.org.localeCompare(b.org)).slice(0, 10),
    unsettled: { calls: unsettledRows.length, costCents: unsettledRows.reduce((s, r) => s + r.costCents, 0), failed: unsettledRows.filter((r) => r.status === "failed").length },
  };
}
