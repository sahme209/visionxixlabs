/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { FlagsPanel } from "../FlagsPanel";

const flip = (o: Record<string, unknown>) => ({ id: "fl", environment: "Production", enabled: true, onVariant: "on", offVariant: "off", plan: "10% → 50% → 100%, 15 minutes apart", steps: [10, 50, 100], stepMinutes: 15, currentStep: 1, currentPercent: 50, status: "rolling_out", scheduledFor: null, nextStepAt: null, holdReason: null, blockedReason: null, blockedDetail: null, revertedReason: null, reason: "Launch the new checkout", createdAt: new Date().toISOString(), completedAt: null, ...o });
const env = (open: unknown) => ({ environmentId: "e1", environment: "Production", slug: "production", tier: "prod", state: { enabled: !!open, onVariant: "on", offVariant: "off", rolloutPercent: 50 }, summary: open ? "On for 50%" : "Off", openFlip: open });
const flag = (key: string, open: unknown) => ({ id: key, key, name: key, description: "", type: "boolean", variants: { on: true, off: false }, defaultOnVariant: "on", defaultOffVariant: "off", environments: [env(open)], recentFlips: [] });
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("puts the flag that needs a person first and summarizes it at the top", async () => {
  const data = { canChange: true, flags: [flag("quiet-flag", null), flag("rolling-flag", flip({})), flag("waiting-flag", flip({ id: "w", status: "awaiting_approval", currentStep: -1, currentPercent: null }))] };
  fetchMock.mockResolvedValue({ json: () => Promise.resolve({ ok: true, data }) });
  render(createElement(FlagsPanel));
  const summary = await screen.findByRole("region", { name: "Flags that need you" });
  expect(summary.textContent).toContain("1 flag needs you");
  expect(summary.textContent).toContain("waiting-flag · Waiting for a second person to approve turning it on in Production.");
  const order = Array.from(document.querySelectorAll("li[data-attention]")).map((li) => li.id);
  expect(order).toEqual(["flag-waiting-flag", "flag-rolling-flag", "flag-quiet-flag"]);
  expect(screen.getByRole("img", { name: "Production: Rollout 10%, 50%, 100%; now at 50%" })).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("update here on their own");
  fireEvent.click(within(summary).getByRole("button", { name: "Show" }));
  expect(document.activeElement?.id).toBe("flag-waiting-flag");
});

it("shows no summary when nothing needs a person", async () => {
  fetchMock.mockResolvedValue({ json: () => Promise.resolve({ ok: true, data: { canChange: true, flags: [flag("quiet-flag", null)] } }) });
  render(createElement(FlagsPanel));
  await screen.findByText(/quiet-flag/, { selector: "code" });
  expect(screen.queryByRole("region", { name: "Flags that need you" })).toBeNull();
});
