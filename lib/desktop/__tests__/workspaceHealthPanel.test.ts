/** @vitest-environment jsdom */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ get: vi.fn(), open: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { getWorkspaceHealth: m.get } }));
vi.mock("../../../desktop/src/lib/cockpitOrigin", () => ({ cockpitOrigin: () => "https://v19.test" }));

import { WorkspaceHealthPanel } from "../../../desktop/src/components/WorkspaceHealthPanel";

afterEach(cleanup);
beforeEach(() => { m.get.mockReset(); });

const scene = {
  tone: "bad", headline: "1 area needs you now", sub: "9 of 10 clear.", unknown: [],
  lines: [
    { id: "desktop_sessions", label: "Desktop sessions", tone: "bad", headline: "1 desktop session problem to look at", bad: 1, wait: 0, href: "/control/audit-security#organization-sessions-heading" },
    { id: "webhooks", label: "Webhooks", tone: "ok", headline: "No webhooks yet", bad: 0, wait: 0, href: "/control/webhooks" },
  ],
};

it("shows each line with its tone in words and opens its cockpit page", async () => {
  m.get.mockResolvedValue({ ok: true, data: { scene } });
  render(createElement(WorkspaceHealthPanel));
  expect(await screen.findByText("1 area needs you now")).toBeTruthy();
  expect(screen.getByText("1 desktop session problem to look at")).toBeTruthy();
  expect(screen.getByRole("img", { name: "Needs you" })).toBeTruthy();
  const open = screen.getByRole("link", { name: "Open Desktop sessions in the cockpit" });
  expect(open.getAttribute("href")).toBe("https://v19.test/control/audit-security#organization-sessions-heading");
});

it("says it couldn't load, assumes nothing, and reads again on retry", async () => {
  m.get.mockResolvedValueOnce({ ok: false, error: "workspace_health_unavailable" }).mockResolvedValueOnce({ ok: true, data: { scene } });
  render(createElement(WorkspaceHealthPanel));
  expect(await screen.findByText(/couldn.t be loaded. Nothing is assumed/)).toBeTruthy();
  expect(screen.queryByText(/clear/i)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /try again|retry/i }));
  expect(await screen.findByText("1 area needs you now")).toBeTruthy();
  expect(m.get).toHaveBeenCalledTimes(2);
});
