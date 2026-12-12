import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PaymentRecoveryPanel } from "../PaymentRecoveryPanel";
import { paymentRecovery } from "@/lib/founder/paymentRecovery";

const now = new Date("2026-12-12T00:00:00Z");
const at = (d: string) => new Date(`${d}T00:00:00Z`);

describe("PaymentRecoveryPanel", () => {
  it("leads with the recovery rate and money at stake, then each failure with a link to its workspace", () => {
    const data = paymentRecovery([
      { organizationId: "org_a", kind: "payment_failed", key: "k1", sentAt: at("2026-11-02") },
      { organizationId: "org_a", kind: "payment_recovered", key: "recovered:k1", sentAt: at("2026-11-04") },
      { organizationId: "org_b", kind: "payment_failed", key: "k2", sentAt: at("2026-12-01") },
    ], new Map([["org_a", { status: "active", monthlyCents: 4_900 }], ["org_b", { status: "past_due", monthlyCents: 19_900 }]]), now);
    const html = renderToStaticMarkup(createElement(PaymentRecoveryPanel, { data }));
    expect(html).toContain("2 plan payments failed in the last 90 days. 1 is still failing, $199 a month at stake");
    expect(html).toContain("Customers usually fixed it in 2 days.");
    expect(html).toContain("100%");
    expect(html).toContain('href="/founder/workspaces/org_b"');
    expect(html).toContain("Failed Nov 2, paid Nov 4");
  });

  it("says when nothing failed and when it could not be read", () => {
    expect(renderToStaticMarkup(createElement(PaymentRecoveryPanel, { data: paymentRecovery([], new Map(), now) }))).toContain("No plan payment failed in the last 90 days.");
    expect(renderToStaticMarkup(createElement(PaymentRecoveryPanel, { data: null }))).toContain("could not be read right now");
  });
});
