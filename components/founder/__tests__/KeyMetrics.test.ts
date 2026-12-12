import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { KeyMetrics } from "../KeyMetrics";
import { saasMetrics } from "@/lib/founder/saasMetrics";

const now = new Date("2026-12-05T00:00:00Z");
const pay = (org: string, at: string, cents: number) => ({ source: "credits" as const, at: `${at}-10T00:00:00Z`, cents, refundedCents: 0, refundedAt: null, org });

describe("KeyMetrics", () => {
  it("shows each number with its month, change and meaning", () => {
    const html = renderToStaticMarkup(createElement(KeyMetrics, { data: saasMetrics([pay("a", "2026-10", 10_000), pay("b", "2026-10", 5_000), pay("a", "2026-11", 12_000)], now) }));
    expect(html).toContain("For November 2026, the last full month");
    expect(html).toContain("$120.00");
    expect(html).toContain("Down from $150.00");
    expect(html).toContain("Customer churn, monthly");
    expect(html).toContain("50%");
    expect(html).toContain("Lifetime value");
    expect(html).toContain("$240.00");
  });

  it("says Not known yet with the reason when there is no money", () => {
    const html = renderToStaticMarkup(createElement(KeyMetrics, { data: saasMetrics([], now) }));
    expect(html).toContain("Not known yet");
    expect(html).toContain("No workspace paid");
  });
});
