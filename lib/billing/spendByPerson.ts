/**
 * Who started a month's AI spend (pure). Owners and admins see, for this month so far or one of
 * the 12 before it, each
 * person's settled AI charges, their share of the month, and calls still waiting for a final cost.
 * Usage events carry triggeredBy: a member's user id (governed workspace AI calls), "system:*" for
 * V19's own scheduled work, "operator:*" for V19 staff, or nothing. A person no longer in the
 * workspace is grouped under "Someone who left the workspace"; a call with no recorded starter is
 * "Not recorded", never shared out among people. Pending calls are counted, never priced.
 */
export interface SpendRow { triggeredBy: string | null; settledCents: number; settledCalls: number; pendingCalls: number }
export interface SpendMember { userId: string; email: string }

export type SpendKind = "member" | "former" | "automated" | "unrecorded";
export interface SpendLine { key: string; label: string; kind: SpendKind; settledCents: number; calls: number; pendingCalls: number; share: number | null }
export interface SpendByPerson { totalCents: number; totalCalls: number; pendingCalls: number; people: number; lines: SpendLine[]; headline: string; sub: string | null }

const LABEL: Record<Exclude<SpendKind, "member">, string> = { former: "Someone who left the workspace", automated: "V19 on a schedule", unrecorded: "Not recorded" };

function kindOf(triggeredBy: string | null, members: ReadonlyMap<string, string>): { key: string; kind: SpendKind; label: string } {
  if (!triggeredBy) return { key: "unrecorded", kind: "unrecorded", label: LABEL.unrecorded };
  if (triggeredBy.startsWith("system:")) return { key: "automated", kind: "automated", label: LABEL.automated };
  if (triggeredBy.startsWith("operator:")) return { key: "unrecorded", kind: "unrecorded", label: LABEL.unrecorded };
  const email = members.get(triggeredBy) ?? members.get(triggeredBy.toLowerCase());
  if (email) return { key: `member:${email}`, kind: "member", label: email };
  return { key: "former", kind: "former", label: LABEL.former };
}

export function spendMoney(cents: number): string {
  return cents >= 100 || cents === 0 ? `$${(cents / 100).toFixed(2)}` : `${cents}¢`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The month a person picked: "YYYY-MM" from the last 12 calendar months (UTC), this month when
 * absent. Anything else is null so the route refuses it rather than guessing a period.
 */
export interface SpendMonth { key: string; start: Date; end: Date; label: string; current: boolean }
export const SPEND_MONTHS_BACK = 12;

export function spendMonth(raw: string | null | undefined, now: Date): SpendMonth | null {
  const thisStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  let year = now.getUTCFullYear();
  let month = now.getUTCMonth();
  if (raw !== null && raw !== undefined && raw !== "") {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(raw);
    if (!m) return null;
    year = Number(m[1]);
    month = Number(m[2]) - 1;
  }
  const start = Date.UTC(year, month, 1);
  const back = (now.getUTCFullYear() - year) * 12 + (now.getUTCMonth() - month);
  if (start > thisStart || back > SPEND_MONTHS_BACK) return null;
  const startDate = new Date(start);
  return {
    key: `${year}-${String(month + 1).padStart(2, "0")}`,
    start: startDate,
    end: new Date(Date.UTC(year, month + 1, 1)),
    label: startDate.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    current: start === thisStart,
  };
}

/** This month first, then the 12 before it, newest first. */
export function spendMonthChoices(now: Date): SpendMonth[] {
  const out: SpendMonth[] = [];
  for (let i = 0; i <= SPEND_MONTHS_BACK; i += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const m = spendMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`, now);
    if (m) out.push(m);
  }
  return out;
}

// A cell that starts with = + - @ (or a tab/return) is quoted with a leading apostrophe so a
// spreadsheet never runs it as a formula; an email can legally start with some of these.
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** One row per line, for chargeback: amounts in cents and dollars so nothing is lost to rounding. */
export function spendCsv(spend: SpendByPerson, month: SpendMonth): string {
  const head = ["month", "started_by", "kind", "settled_cents", "settled_usd", "share_percent", "calls", "calls_still_settling"];
  const rows = spend.lines.map((l) => [month.key, l.label, l.kind, String(l.settledCents), (l.settledCents / 100).toFixed(2), l.share === null ? "" : String(l.share), String(l.calls), String(l.pendingCalls)]);
  rows.push([month.key, "Total", "total", String(spend.totalCents), (spend.totalCents / 100).toFixed(2), spend.totalCents > 0 ? "100" : "", String(spend.totalCalls), String(spend.pendingCalls)]);
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function spendByPerson(input: { rows: readonly SpendRow[]; members: readonly SpendMember[]; when?: string }): SpendByPerson {
  const members = new Map<string, string>();
  for (const m of input.members) { members.set(m.userId, m.email); members.set(m.email.toLowerCase(), m.email); }
  const byKey = new Map<string, SpendLine>();
  for (const r of input.rows) {
    const k = kindOf(r.triggeredBy, members);
    const line = byKey.get(k.key) ?? { key: k.key, label: k.label, kind: k.kind, settledCents: 0, calls: 0, pendingCalls: 0, share: null };
    line.settledCents += Math.max(0, r.settledCents);
    line.calls += Math.max(0, r.settledCalls) + Math.max(0, r.pendingCalls);
    line.pendingCalls += Math.max(0, r.pendingCalls);
    byKey.set(k.key, line);
  }
  const totalCents = [...byKey.values()].reduce((s, l) => s + l.settledCents, 0);
  const order: Record<SpendKind, number> = { member: 0, former: 1, automated: 2, unrecorded: 3 };
  const lines = [...byKey.values()]
    .filter((l) => l.calls > 0)
    .map((l) => ({ ...l, share: totalCents > 0 ? Math.round((l.settledCents / totalCents) * 1000) / 10 : null }))
    .sort((a, b) => b.settledCents - a.settledCents || b.calls - a.calls || order[a.kind] - order[b.kind] || a.label.localeCompare(b.label));
  const people = lines.filter((l) => l.kind === "member").length;
  const totalCalls = lines.reduce((s, l) => s + l.calls, 0);
  const pendingCalls = lines.reduce((s, l) => s + l.pendingCalls, 0);

  // "this month" by default; a past month reads "in November 2026".
  const when = input.when ?? "this month";
  const theSpend = when === "this month" ? "this month's AI spend" : `the AI spend ${when}`;
  if (totalCalls === 0) return { totalCents, totalCalls, pendingCalls, people, lines, headline: `No AI work has been charged ${when}`, sub: null };
  const top = lines[0];
  const headline = totalCents === 0
    ? `${plural(totalCalls, "AI call", "AI calls")} ${when}, none settled yet`
    : top.kind === "member" && top.share !== null && top.share >= 50 && people > 1
      ? `${top.label} started ${Math.round(top.share)}% of ${theSpend}`
      : `${spendMoney(totalCents)} of AI spend ${when}, started by ${plural(people, "person", "people")}`;
  const notes: string[] = [];
  if (pendingCalls > 0) notes.push(`${plural(pendingCalls, "call is", "calls are")} still waiting for a final cost and not in the amounts yet.`);
  const unrecorded = lines.find((l) => l.kind === "unrecorded");
  if (unrecorded) notes.push(`${plural(unrecorded.calls, "call has", "calls have")} no recorded starter, so ${unrecorded.calls === 1 ? "it is" : "they are"} shown apart rather than shared out.`);
  return { totalCents, totalCalls, pendingCalls, people, lines, headline, sub: notes.length ? notes.join(" ") : null };
}
