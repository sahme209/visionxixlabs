import { describe, expect, it } from "vitest";
import { AGENT_REQUEST_REF, moneyText, receiptText, requestReceipt } from "../requestReceipt";

describe("the receipt for one Agent request", () => {
  it("adds settled charges and counts released holds as nothing", () => {
    const receipt = requestReceipt([
      { status: "settled", reservedCents: 20, settledCents: 3 },
      { status: "settled", reservedCents: 20, settledCents: 1 },
      { status: "released", reservedCents: 20, settledCents: null },
    ]);
    expect(receipt).toEqual({ chargedCents: 4, settlingAtMostCents: 0, calls: 2 });
    expect(receiptText(receipt)).toBe("This request: 4¢ of AI credit (2 model calls).");
  });

  it("shows a hold still settling as a ceiling, never as a final price", () => {
    const receipt = requestReceipt([
      { status: "settled", reservedCents: 20, settledCents: 3 },
      { status: "pending_settlement", reservedCents: 9, settledCents: null },
    ]);
    expect(receiptText(receipt)).toBe("This request: 3¢ so far, at most 9¢ more still settling (2 model calls). You're never charged more than the hold.");
    expect(receiptText(requestReceipt([{ status: "reserved", reservedCents: 9, settledCents: null }]))).toBe("This request: at most 9¢ still settling (1 model call). You're never charged more than the hold.");
  });

  it("says nothing was charged when every hold was released or there were none", () => {
    expect(receiptText(requestReceipt([]))).toBe("Nothing was charged for this request.");
    expect(receiptText(requestReceipt([{ status: "released", reservedCents: 9, settledCents: null }]))).toBe("Nothing was charged for this request.");
    expect(receiptText(requestReceipt([{ status: "settled", reservedCents: 9, settledCents: 0 }]))).toBe("This request: nothing charged (1 model call).");
  });

  it("ignores rows that could not be a real charge", () => {
    expect(requestReceipt([{ status: "settled", reservedCents: 9, settledCents: -2 }, { status: "expired", reservedCents: 9, settledCents: null }])).toEqual({ chargedCents: 0, settlingAtMostCents: 0, calls: 0 });
  });

  it("writes small amounts in cents and larger ones in dollars", () => {
    expect(moneyText(7)).toBe("7¢");
    expect(moneyText(120)).toBe("$1.20");
    expect(moneyText(300)).toBe("$3");
  });

  it("only accepts an Agent request id", () => {
    expect(AGENT_REQUEST_REF.test("agent_msg_0b7d1a6e-6f9e-4c3a-9a51-2f6f5f0f1a2b")).toBe(true);
    expect(AGENT_REQUEST_REF.test("agent_msg_0b7d1a6e-6f9e-4c3a-9a51-2f6f5f0f1a2b:1")).toBe(false);
    expect(AGENT_REQUEST_REF.test("goal_x")).toBe(false);
  });
});
