/**
 * Reservoir: this month's AI allowance drawn as a level that drains. The line is what is left at the end
 * of each day, worked back from today's verified remaining amount and the recorded spend of each day.
 * A dotted line carries the recent pace forward to the day the allowance would run out, and the bars
 * underneath show what each day's spend went on. Only the dotted line is an estimate. Pure layout: no
 * I/O, no clock of its own. Months are UTC, like the allowance itself.
 */
import { buildCloseUp, type CloseUp, type CloseUpFact, type CloseUpStepInput } from "../closeUp/closeUp";

/** Recorded spend of one UTC day ("2026-12-06"), split by task label. */
export interface RvDay {
  day: string; byTask: Record<string, number>;
  /** Read only by the close-up of one day: how many calls, the first and last one, and cents per UTC hour ("00" to "23"). */
  calls?: number; firstAt?: string; lastAt?: string; byHour?: Record<string, number>;
}
export interface RvAllowance { poolCents: number; includedRemainingCents: number; heldCents: number }

export interface RvPoint { x: number; y: number }
export interface RvDetail { title: string; steps: CloseUpStepInput[]; facts: Array<CloseUpFact | false> }
export interface RvBar { id: string; x: number; w: number; totalCents: number; label: string; parts: Array<{ task: string; rank: number; y: number; h: number; cents: number }> }
export interface RvScene {
  width: number; height: number; x0: number; x1: number; yTop: number; yBase: number;
  yTicks: Array<{ y: number; label: string }>; xTicks: Array<{ x: number; label: string; today: boolean }>;
  line: RvPoint[]; area: string; now: RvPoint; nowLabel: string;
  /** Where the dotted pace line ends, and whether that is the allowance running out or the month ending. */
  projection: { x: number; y: number; runsOut: boolean; label: string } | null;
  barsTop: number; bars: RvBar[]; tasks: Array<{ task: string; rank: number; cents: number }>;
  headline: string; sub: string; spentCents: number; heldCents: number;
  details: Record<string, RvDetail>;
}

export const RV_MAX_TASKS = 4;
const DAY = 86_400_000;
const PACE_DAYS = 7;

export function rvMoney(cents: number): string {
  const v = Math.max(0, cents) / 100;
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
const axisMoney = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: cents % 100 === 0 ? 0 : 2 })}`;

function niceStep(max: number): number {
  const rough = max / 4;
  const pow = 10 ** Math.floor(Math.log10(Math.max(1, rough)));
  return [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? 10 * pow;
}

export interface RvInput { allowance: RvAllowance; days: readonly RvDay[]; now: Date; width: number }

export function buildReservoir(input: RvInput): RvScene {
  const width = Math.max(520, Math.round(input.width));
  const now = input.now.getTime();
  const monthStart = Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth(), 1);
  const monthEnd = Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth() + 1, 1);
  const dayCount = Math.round((monthEnd - monthStart) / DAY);
  const today = Math.min(dayCount - 1, Math.floor((now - monthStart) / DAY));
  const monthKey = new Date(monthStart).toISOString().slice(0, 8);

  const totals: number[] = Array.from({ length: dayCount }, () => 0);
  const split: Array<Record<string, number>> = Array.from({ length: dayCount }, () => ({}));
  const taskTotal = new Map<string, number>();
  const source = new Map<number, RvDay>();
  for (const d of input.days) {
    if (!d.day.startsWith(monthKey)) continue;
    const i = Number(d.day.slice(8, 10)) - 1;
    if (!(i >= 0 && i <= today)) continue;
    source.set(i, d);
    for (const [task, raw] of Object.entries(d.byTask)) {
      const cents = Math.max(0, Math.round(raw));
      if (cents === 0) continue;
      totals[i] += cents; split[i][task] = (split[i][task] ?? 0) + cents;
      taskTotal.set(task, (taskTotal.get(task) ?? 0) + cents);
    }
  }
  const ranked = [...taskTotal.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const named = ranked.slice(0, ranked.length > RV_MAX_TASKS ? RV_MAX_TASKS - 1 : RV_MAX_TASKS);
  const otherCents = ranked.slice(named.length).reduce((sum, [, c]) => sum + c, 0);
  const tasks = [...named.map(([task, cents], rank) => ({ task, rank, cents })), ...(otherCents > 0 ? [{ task: "Everything else", rank: named.length, cents: otherCents }] : [])];
  const rankOf = new Map(named.map(([task], rank) => [task, rank]));

  const remaining = Math.max(0, input.allowance.includedRemainingCents);
  const spent = totals.reduce((a, b) => a + b, 0);
  // Left at the end of day i = left now + everything recorded after day i. The start of the month is
  // left now + everything recorded this month, which is the pool unless credits were added mid-month.
  const leftAfter: number[] = [];
  let later = 0;
  for (let i = today; i >= 0; i -= 1) { leftAfter[i] = remaining + later; later += totals[i]; }
  const opening = remaining + spent;
  const top = Math.max(opening, input.allowance.poolCents, 100);
  const step = niceStep(top);
  const yMax = Math.ceil(top / step) * step;

  const x0 = 52; const x1 = width - 12; const yTop = 20; const yBase = 200;
  const tx = (t: number) => x0 + ((t - monthStart) / (monthEnd - monthStart)) * (x1 - x0);
  const ty = (cents: number) => yBase - (Math.min(Math.max(cents, 0), yMax) / yMax) * (yBase - yTop);

  const line: RvPoint[] = [{ x: tx(monthStart), y: ty(opening) }];
  for (let i = 0; i < today; i += 1) line.push({ x: tx(monthStart + (i + 1) * DAY), y: ty(leftAfter[i]) });
  const nowPoint = { x: tx(now), y: ty(remaining) };
  line.push(nowPoint);
  const area = `M${line.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}L${nowPoint.x.toFixed(1)} ${yBase}L${line[0].x.toFixed(1)} ${yBase}Z`;

  // Pace: recorded spend over the last days (up to a week, never reaching before the 1st), per day.
  const paceFrom = Math.max(monthStart, now - PACE_DAYS * DAY);
  const firstPaceDay = Math.floor((paceFrom - monthStart) / DAY);
  let paceSpend = 0;
  for (let i = firstPaceDay; i <= today; i += 1) paceSpend += totals[i];
  const perMs = paceSpend / Math.max(now - Math.max(paceFrom, monthStart + firstPaceDay * DAY), DAY / 4);
  let projection: RvScene["projection"] = null;
  if (paceSpend > 0 && remaining > 0) {
    const emptyAt = now + remaining / perMs;
    if (emptyAt < monthEnd) projection = { x: tx(emptyAt), y: yBase, runsOut: true, label: `runs out about ${new Date(emptyAt).getUTCDate()} ${new Date(emptyAt).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}` };
    else projection = { x: tx(monthEnd), y: ty(remaining - perMs * (monthEnd - now)), runsOut: false, label: `about ${rvMoney(remaining - perMs * (monthEnd - now))} left at month end` };
  }

  const barsTop = yBase + 52; const barMax = 64;
  const tallest = Math.max(1, ...totals);
  const dayW = (x1 - x0) / dayCount;
  const bars: RvBar[] = [];
  const details: Record<string, RvDetail> = {};
  const monthShort = new Date(monthStart).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
  for (let i = 0; i <= today; i += 1) {
    if (totals[i] === 0) continue;
    const merged = new Map<number, { task: string; cents: number }>();
    for (const [task, cents] of Object.entries(split[i])) {
      const rank = rankOf.get(task) ?? named.length;
      const cur = merged.get(rank) ?? { task: rank === named.length ? "Everything else" : task, cents: 0 };
      cur.cents += cents; merged.set(rank, cur);
    }
    let y = barsTop;
    const parts = [...merged.entries()].sort((a, b) => a[0] - b[0]).map(([rank, part]) => {
      const h = Math.max(1.5, (part.cents / tallest) * barMax);
      const out = { task: part.task, rank, y, h, cents: part.cents };
      y += h + 1.5;
      return out;
    });
    const id = `day:${monthKey}${String(i + 1).padStart(2, "0")}`;
    const src = source.get(i);
    const dayStart = monthStart + i * DAY;
    const busiest = src?.byHour ? Object.entries(src.byHour).filter(([hh, c]) => /^\d\d$/.test(hh) && c > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] : undefined;
    const steps: CloseUpStepInput[] = [];
    if (src?.firstAt) steps.push({ at: src.firstAt, label: src.calls === 1 ? "The only AI call that day" : "First AI call" });
    if (busiest && (src?.calls ?? 2) > 1) steps.push({ at: new Date(dayStart + Number(busiest[0]) * 3_600_000).toISOString(), label: `Busiest hour starts: ${rvMoney(busiest[1])} in ${busiest[0]}:00 to ${String((Number(busiest[0]) + 1) % 24).padStart(2, "0")}:00` });
    if (src?.lastAt && src.lastAt !== src.firstAt) steps.push({ at: src.lastAt, label: i === today ? "Latest AI call so far" : "Last AI call" });
    details[id] = { title: `${i + 1} ${monthShort} · ${rvMoney(totals[i])} spent`, steps, facts: [
      typeof src?.calls === "number" && { label: "AI calls", value: String(src.calls) },
      { label: "Left at the start", value: rvMoney(leftAfter[i] + totals[i]) }, { label: i === today ? "Left now" : "Left at the end", value: rvMoney(leftAfter[i]) },
      ...Object.entries(split[i]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([task, cents]) => ({ label: task, value: rvMoney(cents) })),
      { label: "Times", value: "UTC, like the allowance month" },
    ] };
    bars.push({ id, x: x0 + i * dayW + Math.max(1, dayW * 0.15), w: Math.max(3, dayW * 0.7), totalCents: totals[i], label: `${i + 1} ${monthShort}: ${rvMoney(totals[i])}`, parts });
  }

  const yTicks = []; for (let v = 0; v <= yMax; v += step) yTicks.push({ y: ty(v), label: axisMoney(v) });
  const every = dayW * 2 >= 26 ? 2 : dayW * 5 >= 26 ? 5 : 10;
  const xTicks = []; for (let i = 0; i < dayCount; i += 1) if (i === today || (i % every === 0 && Math.abs(i - today) >= every / 2)) xTicks.push({ x: x0 + (i + 0.5) * dayW, label: String(i + 1), today: i === today });

  const headline = remaining === 0 ? "This month's AI allowance is used up" : `${rvMoney(remaining)} of AI allowance left this month`;
  const sub = spent === 0 ? "Nothing has been spent yet this month." : projection ? (projection.runsOut ? `At the pace of the last days it ${projection.label}.` : `At the pace of the last days it lasts the month, with ${projection.label}.`) : `${rvMoney(spent)} recorded so far this month.`;
  return { width, height: barsTop + barMax + 14, x0, x1, yTop, yBase, yTicks, xTicks, line, area, now: nowPoint, nowLabel: `${rvMoney(remaining)} now`, projection, barsTop, bars, tasks, headline, sub, spentCents: spent, heldCents: Math.max(0, input.allowance.heldCents), details };
}

/** The close-up of one day's bar: its first, busiest and last recorded moments in UTC, and what it went on. */
export function rvCloseUp(scene: RvScene, id: string, now: Date): CloseUp | null {
  const d = scene.details[id];
  return d ? buildCloseUp({ id, title: d.title, kicker: "One day", steps: d.steps, facts: d.facts, now, timeZone: "UTC" }) : null;
}
