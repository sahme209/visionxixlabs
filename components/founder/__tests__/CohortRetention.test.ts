// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CohortRetentionView } from "../CohortRetention";
import { cohortRetention } from "@/lib/founder/cohorts";
import type { Payment } from "@/lib/founder/monthlyMoney";

afterEach(cleanup);
const pay = (org: string, at: string, cents: number): Payment => ({ source: "credits", at, cents, refundedCents: 0, refundedAt: null, org });

describe("CohortRetentionView", () => {
  it("says so when payments could not be read", () => {
    render(createElement(CohortRetentionView, { data: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
  });

  it("shows money kept and workspaces still paying per cohort", () => {
    const cohorts = cohortRetention([pay("a", "2026-03-02", 10000), pay("a", "2026-04-02", 12000), pay("b", "2026-03-05", 10000)], new Date("2026-05-10T00:00:00Z"), 4);
    render(createElement(CohortRetentionView, { data: { cohorts, testMode: false, capped: false } }));
    const money = screen.getByRole("region", { name: "Money kept" });
    const row = within(money).getByRole("row", { name: /Mar 2026/ });
    expect(row.textContent).toContain("$200");
    expect(row.textContent).toContain("60%");
    const paying = screen.getByRole("region", { name: "Workspaces still paying" });
    expect(within(paying).getByRole("row", { name: /Mar 2026/ }).textContent).toContain("50%");
    expect(screen.getByRole("region", { name: "Across every cohort" }).textContent).toContain("60%");
  });

  it("explains an empty table", () => {
    render(createElement(CohortRetentionView, { data: { cohorts: cohortRetention([], new Date("2026-05-10T00:00:00Z")), testMode: true, capped: false } }));
    expect(screen.getByRole("note").textContent).toContain("test mode");
    expect(screen.getByRole("status").textContent).toContain("No workspace has paid");
  });
});
