import { expect, it } from "vitest";
import { parseDesktopUsageSummary } from "../desktopBillingSummary";

const base = { periodMonth: "2026-12", aiInvocationCount: 1, aiInputTokens: 2, aiOutputTokens: 3, aiCostCents: 4 };
const statement = {
  ai: { settledCents: 3307, pendingCalls: 8 }, savingsCents: 9000,
  paidServices: [{ key: "sealed_archive", name: "Sealed 7-year archive", what: "4 audit windows archived", status: "Paid until 2027-12-06", next: "Renew to archive new ones.", tone: "active", manageHref: "/control/audit-security#sealed-archive", manageLabel: "Manage" }],
  credit: { open: true, packs: [{ sku: "ai_small", priceCents: 1000, creditCents: 1000, bonusCents: 0 }] },
};

it("reads the statement extension and stays readable without it", () => {
  expect(parseDesktopUsageSummary(base)?.statement).toBeUndefined();
  expect(parseDesktopUsageSummary({ ...base, statement })?.statement).toEqual(statement);
  expect(parseDesktopUsageSummary({ ...base, statement: { ...statement, ai: null, paidServices: null } })?.statement).toMatchObject({ ai: null, paidServices: null });
});

it.each([
  ["a free pack", { ...statement, credit: { open: true, packs: [{ sku: "x", priceCents: 0, creditCents: 1000, bonusCents: 0 }] } }],
  ["a negative price", { ...statement, credit: { open: true, packs: [{ sku: "x", priceCents: -5, creditCents: 1000, bonusCents: 0 }] } }],
  ["a manage link that leaves the cockpit", { ...statement, paidServices: [{ ...statement.paidServices[0], manageHref: "https://evil.example/" }] }],
  ["an unknown tone", { ...statement, paidServices: [{ ...statement.paidServices[0], tone: "urgent" }] }],
  ["a malformed settled amount", { ...statement, ai: { settledCents: "33", pendingCalls: 0 } }],
  ["no sales flag", { ...statement, credit: { packs: [] } }],
])("drops the whole extension on %s, keeping the usage figures", (_name, bad) => {
  const parsed = parseDesktopUsageSummary({ ...base, statement: bad });
  expect(parsed?.aiInvocationCount).toBe(1);
  expect(parsed?.statement).toBeUndefined();
});

const receipt = {
  read: true, cardCents: 4750, invoicedCents: 50000,
  lines: [
    { id: "p1", label: "$40 AI credit", detail: "3 Dec · paid by card", amount: "$40", listed: true },
    { id: "p2", label: "$10 AI credit", detail: "5 Dec · paid $10, $2.50 refunded", amount: "$7.50", listed: false },
  ],
};

it("reads the card receipt, and an older server without it", () => {
  expect(parseDesktopUsageSummary({ ...base, statement })?.statement?.receipt).toBeUndefined();
  expect(parseDesktopUsageSummary({ ...base, statement: { ...statement, receipt } })?.statement?.receipt).toEqual(receipt);
  expect(parseDesktopUsageSummary({ ...base, statement: { ...statement, receipt: { ...receipt, cardCents: null } } })?.statement?.receipt?.cardCents).toBeNull();
});

it.each([
  ["a negative total", { ...receipt, cardCents: -1 }],
  ["a line without a label", { ...receipt, lines: [{ ...receipt.lines[0], label: "" }] }],
  ["an unread receipt that still claims lines", { ...receipt, read: false, cardCents: null }],
  ["an unread receipt that still claims a total", { read: false, lines: [], cardCents: 0, invoicedCents: 0 }],
])("drops only the receipt on %s, keeping the statement", (_name, bad) => {
  const parsed = parseDesktopUsageSummary({ ...base, statement: { ...statement, receipt: bad } })?.statement;
  expect(parsed?.ai).toEqual(statement.ai);
  expect(parsed?.receipt).toBeUndefined();
});
