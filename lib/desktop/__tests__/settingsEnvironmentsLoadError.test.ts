/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const f = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/preferences", () => ({ readDesktopPreferences: async () => ({ theme: "dark" }), writeDesktopPreferences: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: new Proxy({ config: {}, getContextRevision: () => 0, subscribeContext: () => () => {}, listEnvironments: f.list }, {
  get: (target, key) => key in target ? target[key as keyof typeof target] : async () => ({ ok: false, error: "unavailable" }),
}) }));
import { SettingsView } from "../../../desktop/src/views/SettingsView";
const identity = { kind: "desktop_session", organizationId: "ws_1", role: "owner", capabilities: [], access: { allowed: true, code: "active", title: "Active", message: "", planTier: "team", billingStatus: "active", accessRequestPath: "/", pricingPath: "/" } } as never;
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });
afterEach(cleanup);

it("puts a failed environment read inside the list with Try again, instead of an empty list", async () => {
  f.list.mockResolvedValueOnce({ ok: false, error: "unavailable" }).mockResolvedValue({ ok: true, data: { environments: [] } });
  render(createElement(SettingsView, { identity, initialSection: "environments" }));
  expect(await screen.findByText("Couldn't load environments")).toBeTruthy();
  expect(screen.queryByText("No environments yet")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(f.list).toHaveBeenCalledTimes(2));
  expect(await screen.findByText("No environments yet")).toBeTruthy();
  expect(screen.queryByText("Couldn't load environments")).toBeNull();
});
