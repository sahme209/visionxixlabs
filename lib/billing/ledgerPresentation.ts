/**
 * How a credit transaction reads in the ledger on Usage and billing: a plain date
 * (Today / Yesterday / 6 Dec 2026, UTC) and one status word with a tone for its dot.
 * Pure: no I/O.
 */
export type LedgerTone = "green" | "amber" | "red" | "neutral";
export type LedgerState = { label: string; tone: LedgerTone };

const DAY_MS = 86_400_000;
const utcDay = (date: Date) => Math.floor(date.getTime() / DAY_MS);
const clock = (date: Date) => `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")} UTC`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function ledgerWhen(date: Date, now: Date): string {
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  const days = utcDay(now) - utcDay(date);
  if (days === 0) return `Today, ${clock(date)}`;
  if (days === 1) return `Yesterday, ${clock(date)}`;
  const day = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  return date.getUTCFullYear() === now.getUTCFullYear() && days > 0 ? `${day}, ${clock(date)}` : `${day} ${date.getUTCFullYear()}`;
}

export function ledgerState(status: string, onInvoice: boolean): LedgerState {
  if (onInvoice) return status === "refunded" ? { label: "Invoice credit removed", tone: "neutral" } : { label: "On invoice", tone: "green" };
  switch (status) {
    case "paid": return { label: "Paid", tone: "green" };
    case "pending": return { label: "Waiting for payment confirmation", tone: "amber" };
    case "partially_refunded": return { label: "Partly refunded", tone: "neutral" };
    case "refunded": return { label: "Refunded", tone: "neutral" };
    case "failed": return { label: "Payment failed", tone: "red" };
    case "expired": return { label: "Checkout expired", tone: "neutral" };
    default: return { label: status.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()), tone: "neutral" };
  }
}

/** Share of the whole as a whole percent; "<1%" for a real but tiny share, null when there is no whole. */
export function shareLabel(part: number, whole: number): string | null {
  if (!(whole > 0) || part < 0) return null;
  if (part === 0) return "0%";
  const pct = (part / whole) * 100;
  return pct < 1 ? "<1%" : `${Math.round(pct)}%`;
}
