// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SecretsPanel } from "../SecretsPanel";

// Synthetic overview: views never carry a value, and the typed value below is a placeholder.
const at = new Date().toISOString();
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const overview = (consumers: unknown[]) => ({
  ok: true,
  data: {
    enabled: true, canManage: true, environments: [{ id: "env_prod", slug: "prod", name: "Production", tier: "prod" }], requests: [],
    counts: { secrets: 1, overdue: 0, dueSoon: 0, staleConsumers: consumers.length ? 1 : 0, awaitingApproval: 0, reused: 0 },
    limits: { maxSecrets: 200, rollbackDays: 30, lookbackDays: 30 },
    secrets: [{
      id: "s1", name: "db_password", reference: "secret://v19/db_password", environmentId: "env_prod", scope: "Production", tier: "prod", description: "",
      version: 2, fingerprint: "fp_2", updatedAt: at, lastReadAt: at, rotateEveryDays: null, rotation: { status: "no_policy", dueAt: null, daysLeft: null },
      versions: [
        { version: 2, fingerprint: "fp_2", source: "set", changeId: null, createdAt: at, retiredAt: null, restorable: false, current: true },
        { version: 1, fingerprint: "fp_1", source: "set", changeId: null, createdAt: at, retiredAt: at, restorable: true, current: false },
      ],
      consumers, rotationComplete: consumers.length === 0, pending: null, reusedInNonProduction: false,
    }],
  },
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("SecretsPanel", () => {
  it("says nothing needs you when every workload runs the current version", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(overview([]))));
    render(createElement(SecretsPanel));
    await waitFor(() => expect(screen.getByText(/Nothing needs you/)).toBeTruthy());
  });

  it("puts an unfinished rotation first and draws the workload under its old version", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(overview([{ kind: "hosting", key: "api:env_prod", label: "checkout-api", lastRunId: "r1", version: 1, lastUsedAt: at, current: false }]))));
    render(createElement(SecretsPanel));
    await waitFor(() => expect(screen.getByText("Needs you (1)")).toBeTruthy());
    expect(screen.getByText(/Rotation not finished/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Hosting" }).getAttribute("href")).toBe("/control/hosting");
    const rail = screen.getByRole("list", { name: /Versions of db_password/ });
    expect(within(rail).getByText(/checkout-api · still here/)).toBeTruthy();
  });

  it("opens the change form on the card and shows the result there", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(overview([])))
      .mockResolvedValueOnce(json({ ok: true, data: { status: "awaiting_approval" } }))
      .mockResolvedValue(json(overview([])));
    vi.stubGlobal("fetch", f);
    render(createElement(SecretsPanel));
    fireEvent.click(await screen.findByRole("button", { name: "Rotate…" }));
    fireEvent.change(screen.getByLabelText(/^Value/), { target: { value: "placeholder-value" } });
    fireEvent.change(screen.getByLabelText(/^Why/), { target: { value: "Quarterly rotation of the password" } });
    fireEvent.click(screen.getByRole("button", { name: "Request change" }));
    await waitFor(() => expect(screen.getByText(/Sent for approval/)).toBeTruthy());
    const sent = JSON.parse(f.mock.calls[1][1].body);
    expect(sent).toMatchObject({ action: "request", change: "set", name: "db_password", environmentId: "env_prod" });
  });
});
