/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DesktopStatementExtras, DesktopUsageSummary } from "../desktopBillingSummary";

const mocks = vi.hoisted(() => ({ open: vi.fn(), checkout: vi.fn(), reservoir: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: mocks.open }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { config: { apiBase: "https://visionxixlabs.com" }, reservoir: mocks.reservoir, creditCheckout: mocks.checkout } }));
import { PlanStatement } from "../../../desktop/src/components/PlanStatement";

const allowance = { available: true as const, baseCents: 2500, addOnCents: 15000, poolCents: 17500, usedCents: 3425, heldCents: 0, includedRemainingCents: 14075, overagePolicy: "block" };
const usage: DesktopUsageSummary = {
  periodMonth: "2026-12", members: 14, aiInvocationCount: 204, aiInputTokens: 23_960_000, aiOutputTokens: 2_476_000, aiCostCents: 2204,
  productionServices: { available: true, services: 6, freeServices: 25, listCents: 9000, chargedCents: 0, reason: "before_charging_starts" },
};
const statement: DesktopStatementExtras = {
  ai: { settledCents: 3307, pendingCalls: 8 }, savingsCents: 9000,
  paidServices: [{ key: "sealed_archive", name: "Sealed 7-year archive", what: "4 audit windows archived", status: "Paid until 2027-12-06", next: "After that, new windows aren't archived until you renew.", tone: "active", manageHref: "/control/audit-security#sealed-archive", manageLabel: "Manage" }],
  credit: { open: true, packs: [{ sku: "ai_small", priceCents: 1000, creditCents: 1000, bonusCents: 0 }, { sku: "ai_medium", priceCents: 4000, creditCents: 4000, bonusCents: 0 }, { sku: "ai_large", priceCents: 50000, creditCents: 50000, bonusCents: 2500 }] },
};
const show = (over: Partial<Parameters<typeof PlanStatement>[0]> = {}) => {
  const refresh = vi.fn();
  render(<PlanStatement usage={usage} statement={statement} allowance={allowance} canManage refresh={refresh} refreshing={false} {...over} />);
  return refresh;
};

beforeEach(() => { vi.resetAllMocks(); mocks.open.mockResolvedValue(undefined); mocks.reservoir.mockResolvedValue({ ok: false, error: "not_loaded" }); });
afterEach(cleanup);

it("shows the balance and the month as a statement with the same total as the cockpit", () => {
  show();
  expect(screen.getByText("AI allowance remaining").parentElement?.textContent).toContain("$140.75");
  expect(screen.getByText("Taken from your balance this month").parentElement?.textContent).toContain("$33.07");
  expect(screen.getByText(/Free this month/).parentElement?.parentElement?.textContent).toContain("$90.00");
  expect(screen.getByRole("button", { name: /Production services/ }).textContent).toContain("6 services this month · 25 free");
});

it("opens each line to what is behind it, one at a time", () => {
  show();
  expect(screen.getByRole("button", { name: /AI usage/ }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("AI calls").parentElement?.textContent).toContain("8 still settling");
  fireEvent.click(screen.getByRole("button", { name: /Paid services/ }));
  expect(screen.queryByText("AI calls")).toBeNull();
  expect(screen.getByText("Sealed 7-year archive")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Manage in cockpit" }));
  expect(mocks.open).toHaveBeenCalledWith(expect.stringMatching(/\/control\/audit-security#sealed-archive$/));
  fireEvent.click(screen.getByRole("button", { name: /Paid services/ }));
  expect(screen.queryByText("Sealed 7-year archive")).toBeNull();
});

it("never shows an unreadable balance as zero and withholds the total when a part is missing", () => {
  show({ allowance: { available: false }, statement: { ...statement, ai: null } });
  expect(screen.getByText("AI allowance remaining").parentElement?.textContent).toContain("Unavailable");
  expect(screen.getByText("AI allowance remaining").parentElement?.textContent).not.toContain("$0.00");
  expect(screen.getByText("Taken from your balance this month").parentElement?.textContent).toContain("Unavailable");
});

it("offers Add credit only to people who can buy, and only when sales are open", () => {
  show({ canManage: false });
  expect(screen.queryByRole("button", { name: "Add credit" })).toBeNull();
  expect(screen.getByText(/Only workspace owners and admins can add credit/)).toBeTruthy();
  cleanup();
  show({ statement: { ...statement, credit: { ...statement.credit, open: false } } });
  expect(screen.queryByRole("button", { name: "Add credit" })).toBeNull();
  expect(screen.getByText("Credit purchases are not open yet.")).toBeTruthy();
});

it("pays on Stripe in the browser with one purchase key per pack and checks for the credit afterwards", async () => {
  mocks.checkout.mockResolvedValueOnce({ ok: false, error: "stripe_checkout_unavailable" }).mockResolvedValue({ ok: true, data: { url: "https://checkout.stripe.com/c/pay/cs_test_1" } });
  const refresh = show();
  fireEvent.click(screen.getByRole("button", { name: "Add credit" }));
  fireEvent.click(screen.getByRole("button", { name: /\$40/ }));
  fireEvent.click(screen.getByRole("button", { name: "Pay $40 on Stripe" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Stripe didn't answer");
  expect(mocks.open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Pay $40 on Stripe" }));
  await screen.findByText(/Finish paying on Stripe's page/);
  expect(mocks.open).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_test_1");
  // The retry reused the first attempt's key, so the server can never start a second purchase.
  expect(mocks.checkout.mock.calls.map((call) => call[0])).toEqual(["ai_medium", "ai_medium"]);
  expect(mocks.checkout.mock.calls[0][1]).toBe(mocks.checkout.mock.calls[1][1]);
  fireEvent.click(screen.getByRole("button", { name: "Check for the credit" }));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("refuses to open a payment page that is not Stripe's", async () => {
  mocks.checkout.mockResolvedValue({ ok: true, data: { url: "https://stripe.com.evil.example/pay" } });
  show();
  fireEvent.click(screen.getByRole("button", { name: "Add credit" }));
  fireEvent.click(screen.getByRole("button", { name: /^Pay .* on Stripe$/ }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("unexpected destination"));
  expect(mocks.open).not.toHaveBeenCalled();
});

it("says what was paid by card under the balance total and opens to each payment in the cockpit", () => {
  show({ statement: { ...statement, receipt: { read: true, cardCents: 4750, invoicedCents: 50000, lines: [
    { id: "p1", label: "$40 AI credit", detail: "3 Dec · paid by card", amount: "$40", listed: true },
    { id: "p2", label: "$10 AI credit", detail: "5 Dec · paid $10, $2.50 refunded", amount: "$7.50", listed: false },
  ] } } });
  const row = screen.getByRole("button", { name: /Paid by card this month/ });
  expect(row.textContent).toContain("$47.50");
  // Card money is never added to what the balance paid.
  expect(screen.getByText("Taken from your balance this month").parentElement?.textContent).toContain("$33.07");
  fireEvent.click(row);
  expect(row.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("3 Dec · paid by card")).toBeTruthy();
  expect(screen.getByText(/\$500 more was added on invoice/)).toBeTruthy();
  const see = screen.getAllByRole("button", { name: "See it in cockpit" });
  fireEvent.click(see[0]);
  expect(mocks.open).toHaveBeenLastCalledWith(expect.stringMatching(/\/control\/usage-billing#tx-p1$/));
  // A payment older than the cockpit's newest rows opens the full list at that row.
  fireEvent.click(see[1]);
  expect(mocks.open).toHaveBeenLastCalledWith(expect.stringMatching(/\/control\/usage-billing\?payments=all#tx-p2$/));
  fireEvent.click(screen.getByRole("button", { name: "See every payment in cockpit" }));
  expect(mocks.open).toHaveBeenLastCalledWith(expect.stringMatching(/\/control\/usage-billing\?payments=all#transactions-heading$/));
});

it("never shows unread card payments as nothing paid, and hides the row on older servers", () => {
  show({ statement: { ...statement, receipt: { read: false, cardCents: null, invoicedCents: 0, lines: [] } } });
  const row = screen.getByRole("button", { name: /Paid by card this month/ });
  expect(row.textContent).toContain("Unavailable");
  fireEvent.click(row);
  expect(screen.getByText(/Payments couldn't be read/)).toBeTruthy();
  expect(screen.queryByText("Nothing paid by card this month.")).toBeNull();
  cleanup();
  show();
  expect(screen.queryByRole("button", { name: /Paid by card this month/ })).toBeNull();
});
