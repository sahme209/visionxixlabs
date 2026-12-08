/**
 * "This month so far" on Usage & billing: the month written as a running statement. One line per
 * thing a workspace could pay for, what each has cost so far, what was free, and the total taken
 * from the prepaid balance. Pure and safe in the browser.
 *
 * A source that could not be read is `null` and its line says "Unavailable"; the total is then
 * withheld too, never summed from the parts that happened to load. A source that does not apply to
 * this workspace is `undefined` and gets no line.
 */

export interface StatementAI { settledCents: number; pendingCalls: number }
export interface StatementServices { services: number; freeServices: number; chargedCents: number; listCents: number; reason: "charged" | "before_charging_starts" | "import_grace" | "within_free" }
export interface StatementPaidServices { active: number; endingSoon: number }

export interface StatementInput {
  ai: StatementAI | null;
  services: StatementServices | null | undefined;
  /** List-price value of production services that was not charged this month. */
  savingsCents: number;
  paidServices: StatementPaidServices | undefined;
  members: number | null;
}

export interface StatementLine {
  key: "ai" | "services" | "paid_services" | "members";
  label: string;
  detail: string;
  /** Formatted amount, or the reason there is none. */
  amount: string;
  href?: string;
  tone?: "amber";
}

export interface MonthStatement {
  lines: StatementLine[];
  /** Null when any charged line could not be read. */
  totalCents: number | null;
  /** List-price value that was free this month; 0 hides the line. */
  freeCents: number;
  /**
   * Before production services are charged: what this month's services would cost at today's
   * published prices once charging starts. Null when there is nothing to preview (the count is
   * unread, within the free services, or already charged).
   */
  preview: { label: string; detail: string; cents: number } | null;
}

export function statementMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export function buildMonthStatement(input: StatementInput): MonthStatement {
  const lines: StatementLine[] = [];

  lines.push(input.ai
    ? { key: "ai", label: "AI usage", detail: input.ai.pendingCalls > 0 ? `Charged at provider cost · ${plural(input.ai.pendingCalls, "action", "actions")} still settling` : "Charged at provider cost, nothing marked up later", amount: `${statementMoney(input.ai.settledCents)} settled`, href: "?tab=usage" }
    : { key: "ai", label: "AI usage", detail: "Usage records couldn't be read", amount: "Settled amount unavailable" });

  if (input.services !== undefined) {
    const s = input.services;
    lines.push(s
      ? {
          key: "services", label: "Production services",
          detail: `${plural(s.services, "service", "services")} this month · ${s.freeServices} free${s.reason === "before_charging_starts" ? " · charging starts 1 July 2027" : s.reason === "import_grace" ? " · waived during your import period" : ""}`,
          amount: statementMoney(s.chargedCents), href: "#services-heading",
        }
      : { key: "services", label: "Production services", detail: "The service count couldn't be read", amount: "Unavailable" });
  }

  if (input.paidServices && input.paidServices.active > 0) {
    const p = input.paidServices;
    lines.push({
      key: "paid_services", label: "Paid services",
      detail: `${p.active} running, paid up front by card · ${p.endingSoon > 0 ? `${p.endingSoon} ending soon` : "nothing renews on its own"}`,
      amount: statementMoney(0), href: "#paid-services", tone: p.endingSoon > 0 ? "amber" : undefined,
    });
  }

  lines.push(input.members === null
    ? { key: "members", label: "Members", detail: "Never charged per user", amount: statementMoney(0) }
    : { key: "members", label: "Members", detail: `${plural(input.members, "person", "people")} · never charged per user`, amount: statementMoney(0), href: "/control/members" });

  const known = input.ai !== null && input.services !== null;
  const totalCents = known ? input.ai!.settledCents + (input.services?.chargedCents ?? 0) : null;
  const s = input.services;
  const preview = s && s.reason === "before_charging_starts" && s.listCents > 0
    ? {
        label: "From 1 July 2027",
        detail: `A month like this one at today's published prices: ${plural(s.services, "service", "services")}, ${s.freeServices} free, ${plural(Math.max(0, s.services - s.freeServices), "service", "services")} paid. Nothing is charged for services before then.`,
        cents: s.listCents,
      }
    : null;
  return { lines, totalCents, freeCents: Math.max(0, input.savingsCents), preview };
}

/** How one amount splits into the parts of a meter, as whole percentages that never exceed 100 together. */
export function balanceParts(input: { totalCents: number; usedCents: number; heldCents: number }): { usedPct: number; heldPct: number; leftPct: number } {
  const total = Math.max(0, input.totalCents);
  if (total === 0) return { usedPct: 0, heldPct: 0, leftPct: 0 };
  const used = Math.min(total, Math.max(0, input.usedCents));
  const held = Math.min(total - used, Math.max(0, input.heldCents));
  const pct = (v: number) => Math.round((v / total) * 1000) / 10;
  const usedPct = pct(used), heldPct = pct(held);
  return { usedPct, heldPct, leftPct: Math.max(0, Math.round((100 - usedPct - heldPct) * 10) / 10) };
}
