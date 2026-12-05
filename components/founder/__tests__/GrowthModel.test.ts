// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { GrowthModel } from "../GrowthModel";
afterEach(cleanup);

const recorded = { startMrrCents: 0, startCustomers: 0, newPerMonth: 1, acquisitionGrowth: 0.1, arpaCents: 2_900, churn: 0.02, expansion: 0.01 };

describe("GrowthModel", () => {
  it("shows the milestones, marks assumed drivers and recomputes when a driver changes", () => {
    render(createElement(GrowthModel, { recorded, assumed: ["arpaCents", "churn"], now: "2026-12-05T00:00:00Z" }));
    expect(screen.getAllByText("assumed")).toHaveLength(2);
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/^Annual run-rate by year: 2026 \$0/);
    const drivers = screen.getByRole("region", { name: "Drivers" });
    const price = within(drivers).getByRole("spinbutton", { name: /Revenue per new customer/ }) as HTMLInputElement;
    expect(price.value).toBe("29");
    const before = screen.getByText("Annual run-rate in 12 months").nextSibling!.textContent;
    fireEvent.change(price, { target: { value: "2900" } });
    expect(screen.getByText("Annual run-rate in 12 months").nextSibling!.textContent).not.toBe(before);
    expect(screen.getByRole("region", { name: "What reaching $100M a year takes" }).textContent).toMatch(/a month|already|Even doubling/);
  });
  it("applies a scenario's growth, churn and expansion", () => {
    render(createElement(GrowthModel, { recorded, assumed: [], now: "2026-12-05T00:00:00Z" }));
    fireEvent.click(screen.getByRole("radio", { name: "Top decile" }));
    expect((screen.getByRole("spinbutton", { name: /Customers lost/ }) as HTMLInputElement).value).toBe("1");
    expect(screen.getByRole("radio", { name: "Top decile" }).getAttribute("aria-checked")).toBe("true");
  });
});
