// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { AutomationLog } from "../AutomationLog";
afterEach(() => cleanup());

describe("AutomationLog", () => {
  it("shows totals per area and the latest lines", () => {
    render(createElement(AutomationLog, { summary: {
      entries: [{ at: "2026-12-01T09:00:00.000Z", area: "billing", text: "Emailed 2 owners of Workspace …123456 about the trial ending.", failed: false }],
      byArea: { billing: { last7: 1, last30: 4, failed7: 0 }, support: { last7: 3, last30: 9, failed7: 1 }, status: { last7: 0, last30: 0, failed7: 0 }, onboarding: { last7: 0, last30: 2, failed7: 0 }, marketing: { last7: 0, last30: 0, failed7: 0 } },
      other30: 5,
    } }));
    const totals = screen.getByRole("region", { name: "By area" });
    expect(within(totals).getByText("3 this week")).toBeTruthy();
    expect(within(totals).getByText(/1 failed this week/)).toBeTruthy();
    expect(screen.getByText("Emailed 2 owners of Workspace …123456 about the trial ending.")).toBeTruthy();
    expect(screen.getByText(/5 other automatic records/)).toBeTruthy();
  });
  it("says when the records could not be read", () => {
    render(createElement(AutomationLog, { summary: null }));
    expect(screen.getByRole("status").textContent).toMatch(/could not be read/);
  });
});
