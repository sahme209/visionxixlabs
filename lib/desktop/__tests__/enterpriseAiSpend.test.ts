/** @vitest-environment jsdom */
import { createElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EnterpriseAiSpend } from "../../../desktop/src/views/SettingsView";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const ai = {
  month: "2026-11", totalBilledCents: 1450,
  workspaces: [
    { organizationId: "ws_a", billedCents: 1150, budgetCents: 1000, percentOfBudget: 115, status: "at_limit" as const },
    { organizationId: "ws_b", billedCents: 300, budgetCents: null, percentOfBudget: null, status: "no_budget" as const },
  ],
  lines: [{ organizationId: "ws_a", person: "=ann@acme.test", billedCents: 1150, inputTokens: 10, outputTokens: 5, calls: 3 }],
};

function Harness({ onSave }: { onSave: (org: string, dollars: string) => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  return createElement(EnterpriseAiSpend, { ai, ownerOf: (o: string) => (o === "ws_a" ? "owner-a@acme.test" : o), draft, setDraft, onSave, input: "", button: "" });
}

describe("enterprise AI spend in desktop settings", () => {
  it("shows spend, budget and status per workspace and saves a central budget", () => {
    const onSave = vi.fn();
    render(createElement(Harness, { onSave }));
    expect(screen.getByText("$14.50")).toBeTruthy();
    expect(screen.getByText("At budget: AI paused")).toBeTruthy();
    expect(screen.getByText("No budget")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Monthly AI budget for owner-a@acme.test"), { target: { value: "25" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);
    expect(onSave).toHaveBeenCalledWith("ws_a", "25");
  });
  it("copies a formula-safe chargeback CSV", async () => {
    const write = vi.fn(async (_text: string) => undefined);
    Object.assign(navigator, { clipboard: { writeText: write } });
    render(createElement(Harness, { onSave: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "Copy chargeback CSV" }));
    await waitFor(() => expect(write).toHaveBeenCalled());
    expect(write.mock.calls[0][0]).toContain("2026-11,owner-a@acme.test,'=ann@acme.test,11.50,3,10,5");
    await screen.findByText(/Copied/);
  });
});
