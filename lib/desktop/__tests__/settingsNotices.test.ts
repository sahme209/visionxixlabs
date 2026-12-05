/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
const f = vi.hoisted(() => ({ hosting: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: new Proxy({ config: {}, listHostingTargets: f.hosting }, {
  get: (target, key) => key in target ? target[key as keyof typeof target] : async () => ({ ok: false, error: "unavailable" }),
}) }));
import { HostingTargetsPanel } from "../../../desktop/src/views/SettingsView";
afterEach(cleanup);

it("shows a failed hosted-apps read as a calm notice with Try again, then the empty state", async () => {
  f.hosting.mockResolvedValueOnce({ ok: false, error: "unavailable" }).mockResolvedValue({ ok: true, data: { targets: [] } });
  render(createElement(HostingTargetsPanel, { environmentId: "env_1" }));
  const alert = await screen.findByRole("alert");
  expect(alert.className).toContain("read-notice");
  expect(alert.getAttribute("data-tone")).toBe("danger");
  fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("No apps hosted on your own servers in this environment.")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(f.hosting).toHaveBeenCalledTimes(2);
});
