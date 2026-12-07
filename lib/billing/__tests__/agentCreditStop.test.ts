import { describe, expect, it } from "vitest";
import { creditArrived, creditStopOffer, isCreditStop, OWN_KEY_STRETCH, usdCents, type CreditStopInput } from "../agentCreditStop";

const packs = [
  { sku: "ai_credits_50", priceCents: 5_000, creditCents: 5_000, bonusCents: 0 },
  { sku: "ai_credits_10", priceCents: 1_000, creditCents: 1_000, bonusCents: 0 },
  { sku: "ai_credits_500", priceCents: 50_000, creditCents: 50_000, bonusCents: 2_500 },
];
const base: CreditStopInput = {
  code: "workspace_ai_credit_pool_exhausted",
  balance: { leftCents: 12, usedCents: 988 },
  monthlyLimitCents: null,
  packs,
  canManageBilling: true,
  purchasesOpen: true,
  now: new Date("2026-12-10T12:00:00Z"),
};

describe("agent credit stop", () => {
  it("knows which issues are about money", () => {
    expect(isCreditStop("workspace_ai_credit_pool_exhausted")).toBe(true);
    expect(isCreditStop("workspace_ai_credit_budget_exceeded")).toBe(true);
    expect(isCreditStop("workspace_ai_invoice_overdue")).toBe(true);
    expect(isCreditStop("workspace_ai_disabled")).toBe(false);
  });

  it("offers a pack in place, says nothing was charged, and removes the risk", () => {
    const offer = creditStopOffer(base);
    expect(offer.title).toBe("Not enough AI credit");
    expect(offer.lead).not.toMatch(/out of AI credit|exhausted/i);
    expect(offer.lead).toContain("nothing was charged");
    expect(offer.lead).toContain("$0.12 left");
    expect(offer.action.kind).toBe("buy");
    expect(offer.assurance).toContain("refundable for 30 days");
    expect(offer.assurance).toContain("never charged more than you prepay");
    expect(offer.otherWay).toContain("own Anthropic or OpenAI key");
    expect(OWN_KEY_STRETCH).toBe(15);
  });

  it("suggests the pack that covers the month at this month's pace", () => {
    const offer = creditStopOffer(base);
    // $9.88 used in ~9.5 days → about $21 more needed; $50 is the smallest pack that covers it.
    expect(offer.action).toMatchObject({ kind: "buy", sku: "ai_credits_50", priceCents: 5_000, label: "Add $50 of credit" });
    if (offer.action.kind === "buy") expect(offer.action.why).toBe("Covers the rest of this month at this month's pace.");
  });

  it("falls back to the smallest pack when there is no pace to read", () => {
    const offer = creditStopOffer({ ...base, balance: null });
    expect(offer.action).toMatchObject({ kind: "buy", sku: "ai_credits_10", label: "Add $10 of credit" });
    expect(offer.lead).not.toContain("left");
  });

  it("never offers a purchase to someone who can't buy", () => {
    const member = creditStopOffer({ ...base, canManageBilling: false });
    expect(member.action.kind).toBe("ask");
    expect(member.action.kind === "ask" && member.action.text).toContain("owner or admin");
    const closed = creditStopOffer({ ...base, purchasesOpen: false });
    expect(closed.action.kind).toBe("ask");
    const none = creditStopOffer({ ...base, packs: [] });
    expect(none.action.kind).toBe("ask");
  });

  it("treats the monthly limit as the customer's own cap, not a failure", () => {
    const offer = creditStopOffer({ ...base, code: "workspace_ai_credit_budget_exceeded", monthlyLimitCents: 20_000 });
    expect(offer.title).toBe("This month's AI limit is reached");
    expect(offer.lead).toContain("caps AI at $200 a month");
    expect(offer.action).toEqual({ kind: "cockpit", href: "/control/usage-billing", label: "Change the limit" });
    expect(creditStopOffer({ ...base, code: "workspace_ai_credit_budget_exceeded", monthlyLimitCents: null }).lead).toContain("has a monthly AI limit");
  });

  it("sends owners to the invoice and keeps deployments out of it", () => {
    const offer = creditStopOffer({ ...base, code: "workspace_ai_invoice_overdue" });
    expect(offer.action).toEqual({ kind: "cockpit", href: "/control/usage-billing?tab=invoices", label: "Pay the invoice" });
    expect(offer.lead).toContain("deployments are not affected");
    expect(creditStopOffer({ ...base, code: "workspace_ai_invoice_overdue", canManageBilling: false }).action.kind).toBe("ask");
  });

  it("counts only a larger paid top-up as arrived credit", () => {
    expect(creditArrived({ addOnCents: 0 }, { addOnCents: 1_000 })).toBe(true);
    expect(creditArrived({ addOnCents: 1_000 }, { addOnCents: 1_000 })).toBe(false);
    expect(creditArrived(null, { addOnCents: 1_000 })).toBe(false);
    expect(creditArrived({ addOnCents: 1_000 }, null)).toBe(false);
  });

  it("formats dollars without stray cents", () => {
    expect(usdCents(5_000)).toBe("$50");
    expect(usdCents(12)).toBe("$0.12");
    expect(usdCents(125_050)).toBe("$1,250.50");
  });
});
