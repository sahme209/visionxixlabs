import { describe, expect, it } from 'vitest';
import { invoiceDate, invoiceDueMinor, invoiceState, invoicesUrgentFirst, invoicesWaiting } from '../invoicePresentation';

const row = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ id, status, currency: 'usd', totalMinor: 2900, createdAt: '2026-10-22T00:00:00Z', ...extra });

describe('invoice presentation', () => {
  it('says each status in plain words with a status colour', () => {
    expect(invoiceState('paid')).toEqual({ label: 'Paid', tone: 'green' });
    expect(invoiceState('open')).toEqual({ label: 'Waiting for payment', tone: 'amber' });
    expect(invoiceState('uncollectible').tone).toBe('red');
    expect(invoiceState('void').label).toBe('Cancelled');
    expect(invoiceState('').label).toBe('Status unavailable');
  });
  it('puts invoices waiting for payment first and keeps the rest in order', () => {
    expect(invoicesUrgentFirst([row('a', 'paid'), row('b', 'open'), row('c', 'void'), row('d', 'open')]).map(r => r.id)).toEqual(['b', 'd', 'a', 'c']);
  });
  it('counts what waits, sums dollars only and never converts other currencies', () => {
    expect(invoicesWaiting([row('a', 'open', { dueMinor: 1000 }), row('b', 'open', { currency: 'eur' }), row('c', 'paid')])).toEqual({ count: 2, usdCents: 1000, otherCurrency: 1 });
    expect(invoicesWaiting([row('c', 'paid')])).toEqual({ count: 0, usdCents: 0, otherCurrency: 0 });
  });
  it('falls back to the total when no amount due was given', () => {
    expect(invoiceDueMinor(row('a', 'open'))).toBe(2900);
    expect(invoiceDueMinor(row('a', 'open', { dueMinor: 0 }))).toBe(2900);
  });
  it('writes the date in UTC and admits when it cannot', () => {
    expect(invoiceDate('2026-10-22T23:59:00Z')).toBe('22 Oct 2026');
    expect(invoiceDate('nope')).toBe('Date unavailable');
  });
});
