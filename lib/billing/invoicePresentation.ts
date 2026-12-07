/** Pure presentation rules for the cockpit Invoices tab. No I/O. */
export type InvoiceTone = 'green' | 'amber' | 'red' | 'neutral';
export interface InvoiceRowLike { id: string; status: string; currency: string; totalMinor: number; dueMinor?: number; createdAt: string }

/** Plain words for a provider invoice status, with the status colour of its dot. */
export function invoiceState(status: string): { label: string; tone: InvoiceTone } {
  switch (status) {
    case 'paid': return { label: 'Paid', tone: 'green' };
    case 'open': return { label: 'Waiting for payment', tone: 'amber' };
    case 'uncollectible': return { label: 'Not collected', tone: 'red' };
    case 'void': return { label: 'Cancelled', tone: 'neutral' };
    case 'draft': return { label: 'Draft, not sent yet', tone: 'neutral' };
    default: return { label: status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Status unavailable', tone: 'neutral' };
  }
}

/** Invoices waiting for payment first; the provider's order is kept otherwise. */
export function invoicesUrgentFirst<T extends InvoiceRowLike>(rows: readonly T[]): T[] {
  return [...rows.filter(row => row.status === 'open'), ...rows.filter(row => row.status !== 'open')];
}

/** What is still to pay for one waiting invoice: the amount due when the provider gave it, else the total. */
export function invoiceDueMinor(row: InvoiceRowLike): number {
  return typeof row.dueMinor === 'number' && Number.isSafeInteger(row.dueMinor) && row.dueMinor > 0 ? row.dueMinor : row.totalMinor;
}

/** Counts what waits for payment on this page. US dollar amounts are summed; other currencies are counted, never converted. */
export function invoicesWaiting(rows: readonly InvoiceRowLike[]): { count: number; usdCents: number; otherCurrency: number } {
  const open = rows.filter(row => row.status === 'open');
  return {
    count: open.length,
    usdCents: open.filter(row => row.currency === 'usd').reduce((sum, row) => sum + invoiceDueMinor(row), 0),
    otherCurrency: open.filter(row => row.currency !== 'usd').length,
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "22 Oct 2026" in UTC, or "Date unavailable". */
export function invoiceDate(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return 'Date unavailable';
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
