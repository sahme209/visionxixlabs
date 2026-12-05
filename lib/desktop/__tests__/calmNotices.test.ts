/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
const f = vi.hoisted(() => ({ streams: vi.fn(), schedules: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: new Proxy({ config: {}, listAuditStreams: f.streams, listEvidenceSchedules: f.schedules }, {
  get: (target, key) => key in target ? target[key as keyof typeof target] : async () => ({ ok: false, error: "unavailable" }),
}) }));
import { AuditStreamsPanel } from "../../../desktop/src/components/AuditStreamsPanel";
import { EvidenceSchedulesPanel } from "../../../desktop/src/components/EvidenceSchedulesPanel";
afterEach(cleanup);

it("never shows a raw error code when audit streams fail to load, and Try again reloads", async () => {
  f.streams.mockResolvedValueOnce({ ok: false, error: "unavailable" }).mockResolvedValue({ ok: true, data: { streams: [], kinds: [], datadogSites: [] } });
  render(createElement(AuditStreamsPanel, { canManage: true }));
  const alert = await screen.findByRole("alert");
  expect(alert.className).toContain("read-notice");
  expect(alert.textContent).toContain("Couldn't load audit streams.");
  expect(alert.textContent).not.toContain("unavailable");
  fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
  await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(f.streams).toHaveBeenCalledTimes(2);
});

it("shows missing audit access as a plain line, not an error", async () => {
  f.schedules.mockResolvedValue({ ok: false, error: "audit_access_required" });
  render(createElement(EvidenceSchedulesPanel, { canManage: false }));
  expect(await screen.findByText("Only people who can read audit evidence can see evidence schedules.")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
