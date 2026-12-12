import { describe, expect, it } from "vitest";
import { buildMonthReceipt, receiptCsv, type ReceiptPurchase } from "../monthReceipt";

const buy = (id: string, extra: Partial<ReceiptPurchase> = {}): ReceiptPurchase => ({ id, name: "AI credit $50", status: "paid", pricePaidCents: 5000, refundedAmountCents: 0, createdAt: new Date("2026-12-03T10:00:00Z"), onInvoice: false, confirmed: true, ...extra });

describe("month receipt", () => {
  it("lists each card payment net of refunds, linked to its transaction, and never counts checkouts that charged nothing", () => {
    const r = buildMonthReceipt({ purchases: [buy("a"), buy("b", { status: "partially_refunded", refundedAmountCents: 2000 }), buy("c", { status: "refunded", refundedAmountCents: 5000 }), buy("d", { status: "pending" }), buy("e", { status: "failed" })], aiSettledCents: 1234, servicesChargedCents: undefined });
    expect(r.card.map((l) => [l.key, l.amount, l.href])).toEqual([["a", "$50", "#tx-a"], ["b", "$30", "#tx-b"], ["c", "0¢", "#tx-c"]]);
    expect(r.card[1].detail).toBe("3 Dec · paid $50, $20 refunded");
    expect(r.card[2].detail).toBe("3 Dec · paid $50, refunded in full");
    expect(r.cardCents).toBe(8000);
  });
  it("keeps invoice credit apart from card payments", () => {
    const r = buildMonthReceipt({ purchases: [buy("i", { onInvoice: true, pricePaidCents: 50000, status: "invoiced" })], aiSettledCents: 0, servicesChargedCents: 0 });
    expect(r.cardCents).toBe(0);
    expect(r.invoicedCents).toBe(50000);
    expect(r.card[0].detail).toContain("on invoice");
  });
  it("shows balance charges with cents under a dollar and links each to its source", () => {
    const r = buildMonthReceipt({ purchases: [], aiSettledCents: 42, servicesChargedCents: 6000 });
    expect(r.balance.map((l) => [l.label, l.amount, l.href])).toEqual([["AI usage", "42¢", "?tab=usage"], ["Production services", "$60", "#services-heading"]]);
    expect(r.balanceCents).toBe(6042);
  });
  it("withholds a total it could not read instead of showing zero", () => {
    const r = buildMonthReceipt({ purchases: null, aiSettledCents: null, servicesChargedCents: null });
    expect(r.cardRead).toBe(false);
    expect(r.cardCents).toBeNull();
    expect(r.balanceCents).toBeNull();
    expect(r.balance.every((l) => l.amount === "Unavailable")).toBe(true);
  });
  it("does not count a payment it cannot confirm and withholds the card total", () => {
    const r = buildMonthReceipt({ purchases: [buy("a"), buy("u", { confirmed: false })], aiSettledCents: 0, servicesChargedCents: undefined });
    expect(r.card[1]).toMatchObject({ amount: "Unavailable", detail: "3 Dec · payment confirmation unavailable" });
    expect(r.cardCents).toBeNull();
  });
  it("leaves out production services that charged nothing", () => {
    expect(buildMonthReceipt({ purchases: [], aiSettledCents: 0, servicesChargedCents: 0 }).balance.map((l) => l.key)).toEqual(["ai"]);
  });
});

describe("receiptCsv", () => {
  it("gives one row per line and keeps the three kinds of money apart", () => {
    const r = buildMonthReceipt({ purchases: [buy("a"), buy("i", { onInvoice: true, pricePaidCents: 50000, status: "invoiced" })], aiSettledCents: 42, servicesChargedCents: 6000 });
    const rows = receiptCsv(r, "2026-12").trimEnd().split("\r\n");
    expect(rows[0]).toBe("month,kind,item,note,amount_cents,amount_usd");
    expect(rows.filter((x) => x.startsWith("2026-12,paid_by_card,"))).toHaveLength(1);
    expect(rows.find((x) => x.startsWith("2026-12,added_on_invoice,"))).toContain(",50000,500.00");
    expect(rows.find((x) => x.includes(",taken_from_balance,AI usage,"))).toContain(",42,0.42");
    expect(rows.find((x) => x.includes("total_paid_by_card"))).toContain(`,${r.cardCents},`);
    expect(rows.find((x) => x.includes("total_added_on_invoice"))).toContain(",50000,500.00");
    expect(rows.at(-1)).toContain("total_taken_from_balance,Total taken from your balance,already paid for by the balance,6042,60.42");
  });
  it("leaves an unread or unconfirmed amount empty and says why, never 0", () => {
    const unread = receiptCsv(buildMonthReceipt({ purchases: null, aiSettledCents: null, servicesChargedCents: null }), "2026-11").trimEnd().split("\r\n");
    expect(unread.find((x) => x.includes("AI usage"))).toMatch(/unavailable: .*,,$/);
    expect(unread.find((x) => x.includes("total_paid_by_card"))).toMatch(/unavailable: payments couldn't be read,,$/);
    expect(unread.at(-1)).toMatch(/unavailable: a source couldn't be read,,$/);
    const unconfirmed = receiptCsv(buildMonthReceipt({ purchases: [buy("u", { confirmed: false })], aiSettledCents: 0, servicesChargedCents: undefined }), "2026-11");
    expect(unconfirmed).toContain("total_paid_by_card,Total paid by card,unavailable: one payment couldn't be confirmed,,");
    expect(unconfirmed).not.toContain("total_added_on_invoice");
  });
  it("never lets an item name run as a spreadsheet formula", () => {
    const csv = receiptCsv(buildMonthReceipt({ purchases: [buy("x", { name: "=HYPERLINK(1)" })], aiSettledCents: 0, servicesChargedCents: undefined }), "2026-12");
    expect(csv).toContain(",'=HYPERLINK(1),");
  });
});
