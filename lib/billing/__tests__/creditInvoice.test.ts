import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock("../stripeHelper", () => ({ createStripeCreditInvoice: m.dispatch }));

type Row = Record<string, any>;
const db = vi.hoisted(() => ({ purchases: [] as Row[], invoices: [] as Row[], owner: { email: "cfo@acme.example", emailVerifiedAt: new Date() } as Row | null }));
vi.mock("@/lib/db", () => {
  const match = (r: Row, w: Row): boolean => Object.entries(w).every(([k, v]) => {
    if (k === "NOT") return !match(r, v as Row);
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("in" in v) return (v.in as unknown[]).includes(r[k]);
      if ("gt" in v) return r[k] > v.gt;
      if ("gte" in v) return r[k] >= v.gte;
    }
    return r[k] === v;
  });
  const purchase = {
    findMany: async ({ where, distinct }: any) => {
      const rows = db.purchases.filter((r) => match(r, where));
      return distinct ? [...new Map(rows.map((r) => [r.periodMonth, r])).values()] : rows;
    },
    aggregate: async ({ where }: any) => ({ _sum: { pricePaidCents: db.purchases.filter((r) => match(r, where)).reduce((a, r) => a + r.pricePaidCents, 0) || null } }),
    upsert: async ({ where, create }: any) => {
      const found = db.purchases.find((r) => r.organizationId === where.organizationId_idempotencyKey.organizationId && r.idempotencyKey === where.organizationId_idempotencyKey.idempotencyKey);
      if (found) return found;
      const row = { id: `p${db.purchases.length + 1}`, createdAt: new Date(), reversedAICreditsCents: 0, ...create };
      db.purchases.push(row); return row;
    },
    update: async ({ where, data }: any) => Object.assign(db.purchases.find((r) => r.id === where.id)!, data),
    updateMany: async ({ where, data }: any) => { const rows = db.purchases.filter((r) => match(r, where)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
    findUniqueOrThrow: async ({ where }: any) => db.purchases.find((r) => r.id === where.id)!,
    findUnique: async ({ where }: any) => db.purchases.find((r) => r.id === where.id) ?? null,
  };
  const invoice = {
    findMany: async ({ where }: any) => db.invoices.filter((r) => match(r, where)),
    findUnique: async ({ where }: any) => db.invoices.find((r) => match(r, where)) ?? null,
    findFirst: async ({ where }: any) => db.invoices.filter((r) => match(r, where)).at(-1) ?? null,
    create: async ({ data }: any) => { const row = { id: `ci${db.invoices.length + 1}`, createdAt: new Date(), paidAt: null, ...data }; db.invoices.push(row); return row; },
    update: async ({ where, data }: any) => Object.assign(db.invoices.find((r) => r.id === where.id)!, data),
    updateMany: async ({ where, data }: any) => { const rows = db.invoices.filter((r) => match(r, where)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
  };
  const prisma: any = {
    addOnPurchase: purchase, creditInvoice: invoice,
    orgMembership: { findFirst: async () => (db.owner ? { userId: "u-owner" } : null) },
    user: { findUnique: async () => db.owner },
  };
  prisma.$transaction = async (fn: (tx: any) => unknown) => fn(prisma);
  prisma.$executeRaw = async () => 1;
  return { prisma };
});

import { CREDIT_INVOICE, creditInvoiceEligibility, invoiceEventStatus, prepayInvoiceEligibility, purchaseOrderNumber, validInvoiceAmount, validPrepayAmount } from "../creditInvoiceTerms";
import { applyCreditInvoiceEvent, issueCreditInvoice, issuePrepayInvoice, readCreditInvoiceState } from "../creditInvoice";
import { hasOverdueCreditInvoice } from "../creditInvoiceOverdue";

const paidMonth = (month: string) => db.purchases.push({ id: `paid-${month}`, organizationId: "org", sku: "ai_credits_500", pricePaidCents: 50_000, status: "paid", periodMonth: month, idempotencyKey: month, deliveredAICreditsCents: 50_000, createdAt: new Date("2026-01-01") });
const now = new Date("2026-11-29T12:00:00Z");
const issue = (amountCents: number, key = "k".repeat(20)) => issueCreditInvoice({ organizationId: "org", actorId: "u", email: "cfo@acme.example", companyName: "acme.example", amountCents, idempotencyKey: key }, now);

beforeEach(() => {
  db.purchases.length = 0; db.invoices.length = 0;
  db.owner = { email: "cfo@acme.example", emailVerifiedAt: new Date() };
  m.dispatch.mockReset();
  m.dispatch.mockImplementation(async (input: any) => ({ ok: true, invoiceId: `in_${input.purchaseId}`, customerId: "cus_1", hostedInvoiceUrl: "https://invoice.stripe.com/x", livemode: false }));
});

describe("pay by invoice policy", () => {
  it("needs a company domain, 3 paid months, no overdue invoice and room under $25,000", () => {
    const base = { domain: "acme.example", paidMonths: 3, outstandingCents: 0, overdue: false };
    expect(creditInvoiceEligibility(base)).toEqual({ eligible: true, availableCents: 2_500_000 });
    expect(creditInvoiceEligibility({ ...base, domain: null })).toMatchObject({ reason: "no_company_domain" });
    expect(creditInvoiceEligibility({ ...base, paidMonths: 2 })).toMatchObject({ reason: "not_enough_paid_months" });
    expect(creditInvoiceEligibility({ ...base, overdue: true })).toMatchObject({ reason: "invoice_overdue" });
    expect(creditInvoiceEligibility({ ...base, outstandingCents: 2_460_000 })).toMatchObject({ reason: "limit_reached" });
    expect(creditInvoiceEligibility({ ...base, outstandingCents: 2_000_000 })).toEqual({ eligible: true, availableCents: 500_000 });
  });
  it("accepts whole dollars from $500 up to the remaining limit", () => {
    expect(validInvoiceAmount(50_000, 2_500_000)).toBe(true);
    expect(validInvoiceAmount(49_900, 2_500_000)).toBe(false);
    expect(validInvoiceAmount(50_050, 2_500_000)).toBe(false);
    expect(validInvoiceAmount(2_500_100, 2_500_000)).toBe(false);
  });
  it("maps only invoice lifecycle events", () => {
    expect(invoiceEventStatus("invoice.paid")).toBe("paid");
    expect(invoiceEventStatus("invoice.voided")).toBe("void");
    expect(invoiceEventStatus("invoice.marked_uncollectible")).toBe("uncollectible");
    expect(invoiceEventStatus("invoice.finalized")).toBeNull();
  });
});

describe("issuing an invoice", () => {
  it("refuses until the workspace has paid in 3 different months", async () => {
    paidMonth("2026-09"); paidMonth("2026-10");
    expect(await issue(100_000)).toMatchObject({ ok: false, error: "not_eligible", reason: "not_enough_paid_months" });
    expect(m.dispatch).not.toHaveBeenCalled();
  });

  it("refuses personal mail", async () => {
    ["2026-08", "2026-09", "2026-10"].forEach(paidMonth);
    db.owner = { email: "me@gmail.com", emailVerifiedAt: new Date() };
    expect(await issue(100_000)).toMatchObject({ ok: false, reason: "no_company_domain" });
  });

  it("adds the credit only after Stripe confirms the invoice, due in 30 days", async () => {
    ["2026-08", "2026-09", "2026-10"].forEach(paidMonth);
    const out = await issue(500_000);
    expect(out).toMatchObject({ ok: true, amountCents: 500_000, dueAt: "2026-12-29T12:00:00.000Z" });
    const credit = db.purchases.find((p) => p.sku === CREDIT_INVOICE.sku)!;
    expect(credit).toMatchObject({ status: "paid", deliveredAICreditsCents: 500_000, pricePaidCents: 500_000 });
    expect(db.invoices[0]).toMatchObject({ status: "open", amountCents: 500_000, stripeInvoiceId: `in_${credit.id}` });
    expect(m.dispatch).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 500_000, daysUntilDue: 30, existingCustomerId: null, purpose: "axiom_credit_invoice" }));
  });

  it("does not count unpaid invoice credit as a paid month, and enforces the $25,000 limit", async () => {
    ["2026-08", "2026-09", "2026-10"].forEach(paidMonth);
    expect(await issue(2_000_000, "a".repeat(20))).toMatchObject({ ok: true });
    expect(await issue(600_000, "b".repeat(20))).toMatchObject({ ok: false, error: "amount_invalid" });
    expect(await issue(500_000, "c".repeat(20))).toMatchObject({ ok: true });
    expect((await readCreditInvoiceState("org", now)).eligibility).toMatchObject({ eligible: false, reason: "limit_reached" });
    expect(m.dispatch.mock.calls[1][0].existingCustomerId).toBe("cus_1");
  });

  it("a retry with the same key never invoices twice", async () => {
    ["2026-08", "2026-09", "2026-10"].forEach(paidMonth);
    await issue(100_000);
    await issue(100_000);
    expect(m.dispatch).toHaveBeenCalledOnce();
    expect(db.invoices).toHaveLength(1);
  });

  it("adds no credit when Stripe does not confirm", async () => {
    ["2026-08", "2026-09", "2026-10"].forEach(paidMonth);
    m.dispatch.mockResolvedValue({ ok: false, outcome: "unknown", reason: "timeout" });
    expect(await issue(100_000)).toMatchObject({ ok: false, error: "invoice_unconfirmed" });
    expect(db.purchases.find((p) => p.sku === CREDIT_INVOICE.sku)).toMatchObject({ status: "pending", deliveredAICreditsCents: 0 });
    m.dispatch.mockResolvedValue({ ok: false, outcome: "not_dispatched", reason: "closed" });
    expect(await issue(100_000, "z".repeat(20))).toMatchObject({ ok: false, error: "invoicing_closed" });
    expect(db.invoices).toHaveLength(0);
  });
});

describe("invoice events and the AI pause", () => {
  async function issued() {
    ["2026-08", "2026-09", "2026-10"].forEach(paidMonth);
    await issue(100_000);
    return db.invoices[0];
  }
  const meta = (inv: Row) => ({ organizationId: "org", addOnPurchaseId: inv.purchaseId });

  it("marks an invoice paid, idempotently", async () => {
    const inv = await issued();
    expect(await applyCreditInvoiceEvent({ type: "invoice.paid", livemode: false }, { id: inv.stripeInvoiceId, metadata: meta(inv) }, now)).toBe("applied");
    expect(await applyCreditInvoiceEvent({ type: "invoice.paid", livemode: false }, { id: inv.stripeInvoiceId, metadata: meta(inv) }, now)).toBe("unchanged");
    expect(inv).toMatchObject({ status: "paid", paidAt: now });
  });

  it("removes the credit when an invoice is voided", async () => {
    const inv = await issued();
    await applyCreditInvoiceEvent({ type: "invoice.voided", livemode: false }, { id: inv.stripeInvoiceId, metadata: meta(inv) }, now);
    expect(db.purchases.find((p) => p.id === inv.purchaseId)).toMatchObject({ status: "refunded", reversedAICreditsCents: 100_000 });
  });

  it("removes the credit when uncollectible and restores it if later paid", async () => {
    const inv = await issued();
    await applyCreditInvoiceEvent({ type: "invoice.marked_uncollectible", livemode: false }, { id: inv.stripeInvoiceId, metadata: meta(inv) }, now);
    expect(db.purchases.find((p) => p.id === inv.purchaseId)).toMatchObject({ status: "refunded" });
    await applyCreditInvoiceEvent({ type: "invoice.paid", livemode: false }, { id: inv.stripeInvoiceId, metadata: meta(inv) }, now);
    expect(db.purchases.find((p) => p.id === inv.purchaseId)).toMatchObject({ status: "paid", reversedAICreditsCents: 0 });
  });

  it("rejects events whose mode, workspace or purchase do not match", async () => {
    const inv = await issued();
    expect(await applyCreditInvoiceEvent({ type: "invoice.paid", livemode: true }, { id: inv.stripeInvoiceId, metadata: meta(inv) }, now)).toBe("invalid");
    expect(await applyCreditInvoiceEvent({ type: "invoice.paid", livemode: false }, { id: inv.stripeInvoiceId, metadata: { ...meta(inv), organizationId: "other" } }, now)).toBe("invalid");
    expect(await applyCreditInvoiceEvent({ type: "invoice.paid", livemode: false }, { id: "in_unknown", metadata: meta(inv) }, now)).toBe("invalid");
    expect(inv.status).toBe("open");
  });

  it("an overdue invoice blocks new invoices", async () => {
    await issued();
    const later = new Date("2027-01-15T00:00:00Z");
    expect((await readCreditInvoiceState("org", later)).eligibility).toMatchObject({ reason: "invoice_overdue" });
  });

  it("the admission check asks for open-and-past-due or uncollectible invoices", async () => {
    const tx = { $queryRawUnsafe: vi.fn(async () => [{ overdue: true }]) };
    expect(await hasOverdueCreditInvoice(tx as any, "org", now)).toBe(true);
    const [sql, org, at] = tx.$queryRawUnsafe.mock.calls[0] as unknown as [string, string, string];
    expect(sql).toMatch(/status='open' AND "dueAt" </);
    expect(sql).toMatch(/status='uncollectible'/);
    expect([org, at]).toEqual(["org", now.toISOString()]);
    tx.$queryRawUnsafe.mockResolvedValue([{ overdue: false }]);
    expect(await hasOverdueCreditInvoice(tx as any, "org", now)).toBe(false);
  });
});

describe("invoice first, credit when paid", () => {
  const prepay = (amountCents = 20_000, key = "p".repeat(20), poNumber: string | null = "PO-4471") =>
    issuePrepayInvoice({ organizationId: "org", actorId: "u", email: "cfo@acme.example", companyName: "acme.example", amountCents, idempotencyKey: key, poNumber }, now);
  const meta = (inv: Row) => ({ organizationId: "org", addOnPurchaseId: inv.purchaseId });
  const event = (type: string, inv: Row) => applyCreditInvoiceEvent({ type, livemode: false }, { id: inv.stripeInvoiceId, metadata: meta(inv) }, now);

  it("needs only a company domain, with at most 3 unpaid at once", () => {
    expect(prepayInvoiceEligibility({ domain: "acme.example", awaiting: 0 })).toMatchObject({ eligible: true });
    expect(prepayInvoiceEligibility({ domain: null, awaiting: 0 })).toMatchObject({ eligible: false, reason: "no_company_domain" });
    expect(prepayInvoiceEligibility({ domain: "acme.example", awaiting: 3 })).toMatchObject({ eligible: false, reason: "too_many_awaiting" });
  });

  it("accepts whole dollars from $100 to $25,000", () => {
    expect(validPrepayAmount(10_000)).toBe(true);
    expect(validPrepayAmount(2_500_000)).toBe(true);
    expect(validPrepayAmount(9_900)).toBe(false);
    expect(validPrepayAmount(10_050)).toBe(false);
    expect(validPrepayAmount(2_500_100)).toBe(false);
  });

  it("reads a purchase order number or refuses odd ones", () => {
    expect(purchaseOrderNumber(undefined)).toBeNull();
    expect(purchaseOrderNumber("  ")).toBeNull();
    expect(purchaseOrderNumber("  PO  4471 ")).toBe("PO 4471");
    expect(purchaseOrderNumber("4500012345/01")).toBe("4500012345/01");
    expect(purchaseOrderNumber("<script>")).toBe("invalid");
    expect(purchaseOrderNumber("x".repeat(41))).toBe("invalid");
    expect(purchaseOrderNumber(42)).toBe("invalid");
  });

  it("works on day one, sends the PO number and adds no credit yet", async () => {
    const result = await prepay();
    expect(result).toMatchObject({ ok: true, amountCents: 20_000 });
    expect(m.dispatch).toHaveBeenCalledWith(expect.objectContaining({ poNumber: "PO-4471", amountCents: 20_000, daysUntilDue: 30 }));
    expect(db.invoices[0]).toMatchObject({ status: "awaiting_payment" });
    expect(db.purchases[0]).toMatchObject({ sku: "invoice_prepay_credit", status: "pending", deliveredAICreditsCents: 0 });
  });

  it("refuses personal mail and a fourth unpaid invoice", async () => {
    db.owner = { email: "me@gmail.com", emailVerifiedAt: new Date() };
    expect(await prepay()).toMatchObject({ ok: false, error: "not_eligible", reason: "no_company_domain" });
    db.owner = { email: "cfo@acme.example", emailVerifiedAt: new Date() };
    for (const k of ["a", "b", "c"]) expect(await prepay(20_000, k.repeat(20))).toMatchObject({ ok: true });
    expect(await prepay(20_000, "d".repeat(20))).toMatchObject({ ok: false, reason: "too_many_awaiting" });
  });

  it("a retry with the same key never invoices twice", async () => {
    await prepay();
    await prepay();
    expect(m.dispatch).toHaveBeenCalledTimes(1);
    expect(db.invoices).toHaveLength(1);
  });

  it("adds the credit once when paid", async () => {
    await prepay();
    const inv = db.invoices[0];
    expect(await event("invoice.paid", inv)).toBe("applied");
    expect(await event("invoice.paid", inv)).toBe("unchanged");
    expect(inv).toMatchObject({ status: "paid", paidAt: now });
    expect(db.purchases[0]).toMatchObject({ status: "paid", deliveredAICreditsCents: 20_000, appliedAt: now });
  });

  it("voided adds nothing and takes nothing", async () => {
    await prepay();
    const inv = db.invoices[0];
    expect(await event("invoice.voided", inv)).toBe("applied");
    expect(inv.status).toBe("void");
    expect(db.purchases[0]).toMatchObject({ status: "failed", deliveredAICreditsCents: 0 });
  });

  it("uncollectible closes it, and a late payment still adds the credit", async () => {
    await prepay();
    const inv = db.invoices[0];
    await event("invoice.marked_uncollectible", inv);
    expect(inv.status).toBe("void");
    expect(await event("invoice.paid", inv)).toBe("applied");
    expect(db.purchases[0]).toMatchObject({ status: "paid", deliveredAICreditsCents: 20_000 });
  });

  it("an unpaid invoice is never overdue and never counts against the net-30 limit", async () => {
    ["2026-08", "2026-09", "2026-10"].forEach(paidMonth);
    await prepay(2_000_000);
    const later = new Date("2027-03-01T00:00:00Z");
    const state = await readCreditInvoiceState("org", later);
    expect(state.eligibility).toEqual({ eligible: true, availableCents: 2_500_000 });
    expect(state.prepay).toMatchObject({ eligible: true });
    expect(state.invoices[0]).toMatchObject({ status: "awaiting_payment", payUrl: "https://invoice.stripe.com/x" });
  });
});
