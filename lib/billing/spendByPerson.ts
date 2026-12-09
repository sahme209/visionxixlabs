/**
 * Who started this month's AI spend (pure). Owners and admins see, for the month so far, each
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

export function spendByPerson(input: { rows: readonly SpendRow[]; members: readonly SpendMember[] }): SpendByPerson {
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

  if (totalCalls === 0) return { totalCents, totalCalls, pendingCalls, people, lines, headline: "No AI work has been charged this month", sub: null };
  const top = lines[0];
  const headline = totalCents === 0
    ? `${plural(totalCalls, "AI call", "AI calls")} this month, none settled yet`
    : top.kind === "member" && top.share !== null && top.share >= 50 && people > 1
      ? `${top.label} started ${Math.round(top.share)}% of this month's AI spend`
      : `${spendMoney(totalCents)} of AI spend this month, started by ${plural(people, "person", "people")}`;
  const notes: string[] = [];
  if (pendingCalls > 0) notes.push(`${plural(pendingCalls, "call is", "calls are")} still waiting for a final cost and not in the amounts yet.`);
  const unrecorded = lines.find((l) => l.kind === "unrecorded");
  if (unrecorded) notes.push(`${plural(unrecorded.calls, "call has", "calls have")} no recorded starter, so ${unrecorded.calls === 1 ? "it is" : "they are"} shown apart rather than shared out.`);
  return { totalCents, totalCalls, pendingCalls, people, lines, headline, sub: notes.length ? notes.join(" ") : null };
}
