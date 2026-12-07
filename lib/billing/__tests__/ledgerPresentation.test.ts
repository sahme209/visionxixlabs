import { describe, expect, it } from "vitest";
import { ledgerState, ledgerWhen, shareLabel } from "../ledgerPresentation";

const now = new Date("2026-12-07T17:00:00Z");
describe("ledgerWhen", () => {
  it("says Today and Yesterday with the UTC time", () => {
    expect(ledgerWhen(new Date("2026-12-07T09:05:00Z"), now)).toBe("Today, 09:05 UTC");
    expect(ledgerWhen(new Date("2026-12-06T23:59:00Z"), now)).toBe("Yesterday, 23:59 UTC");
  });
  it("drops the year inside this year and the time for older years", () => {
    expect(ledgerWhen(new Date("2026-03-02T14:30:00Z"), now)).toBe("2 Mar, 14:30 UTC");
    expect(ledgerWhen(new Date("2025-11-20T14:30:00Z"), now)).toBe("20 Nov 2025");
  });
  it("never guesses a date it cannot read", () => {
    expect(ledgerWhen(new Date("nope"), now)).toBe("Date unavailable");
  });
});
describe("ledgerState", () => {
  it("uses plain words and one tone per state", () => {
    expect(ledgerState("paid", false)).toEqual({ label: "Paid", tone: "green" });
    expect(ledgerState("pending", false).tone).toBe("amber");
    expect(ledgerState("failed", false)).toEqual({ label: "Payment failed", tone: "red" });
    expect(ledgerState("partially_refunded", false).label).toBe("Partly refunded");
    expect(ledgerState("something_new", false).label).toBe("Something new");
  });
  it("never calls invoiced credit paid", () => {
    expect(ledgerState("paid", true).label).toBe("On invoice");
    expect(ledgerState("refunded", true).label).toBe("Invoice credit removed");
  });
});
describe("shareLabel", () => {
  it("rounds, keeps tiny shares visible and refuses an empty whole", () => {
    expect(shareLabel(50, 200)).toBe("25%");
    expect(shareLabel(1, 1000)).toBe("<1%");
    expect(shareLabel(0, 10)).toBe("0%");
    expect(shareLabel(5, 0)).toBeNull();
  });
});
