// @vitest-environment jsdom
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RenewalDisclosure, renewalText } from "../RenewalDisclosure";
import TermsPage from "@/app/terms/page";

describe("automatic renewal terms", () => {
  it("states that it renews, how often, the price, until when, and how to cancel", () => {
    expect(renewalText({ interval: "monthly", pricePerUserCents: 2900, planName: "Pro" })).toBe("Pro is a subscription. It renews automatically every month at $29 per user per month, until you cancel. Cancel anytime in Usage & billing; you keep access until the end of the period you paid for.");
    expect(renewalText({ interval: "annual", pricePerUserCents: 2400 })).toContain("renews automatically every year at $24 per user per month, billed yearly");
    expect(renewalText({ interval: "monthly" })).toContain("at the price shown at checkout");
  });
  it("renders next to the button", () => {
    render(createElement(RenewalDisclosure, { interval: "monthly", pricePerUserCents: 1950 }));
    expect(screen.getByText(/renews automatically every month at \$19\.50/)).toBeTruthy();
  });
});

describe("terms", () => {
  it("state who may use V19 and how to send a copyright notice", () => {
    const { container } = render(createElement(TermsPage));
    expect(container.querySelector("#eligibility")?.textContent).toMatch(/at least 18 years old/);
    expect(container.querySelector("#copyright")?.textContent).toMatch(/designated copyright agent/);
  });
});
