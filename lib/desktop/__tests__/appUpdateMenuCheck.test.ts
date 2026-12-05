/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ invoke: vi.fn(), policy: { kind: "ok", policy: { updateNotices: true } } as unknown }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: m.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../../../desktop/src/lib/managedPolicyStore", () => ({ useManagedPolicy: () => m.policy }));
import { AppUpdateBanner, AppUpdateSettings, FloatingAppUpdateNotice } from "../../../desktop/src/components/AppUpdates";
import { checkForUpdate, requestUpdateCheck, resetAppUpdatesForTests } from "../../../desktop/src/lib/appUpdates";
import { readFileSync } from "node:fs";

const SUPPORTED = { supported: true, reason: "direct", installedVersion: "0.1.35" };

beforeEach(() => { resetAppUpdatesForTests(); m.invoke.mockReset(); m.policy = { kind: "ok", policy: { updateNotices: true } }; });
afterEach(cleanup);

it("Check for Updates… from the app menu reports an up-to-date app in the notice", async () => {
  m.invoke.mockImplementation(async (cmd: string) => cmd === "update_support" ? SUPPORTED : null);
  render(createElement(AppUpdateBanner));
  expect(screen.queryByRole("status")).toBeNull();
  await act(async () => { requestUpdateCheck(); });
  expect(await screen.findByText(/^You're up to date \(version 0\.1\.35\)\. Checked at /)).toBeTruthy();
  expect(m.invoke).toHaveBeenCalledWith("update_check", { intent: "update" });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("status")).toBeNull();
});

it("offers the update in place, even after an earlier Later", async () => {
  const offer = { version: "0.1.36", kind: "update", reason: "", releasePage: null, publishedAt: null };
  m.invoke.mockImplementation(async (cmd: string) => cmd === "update_support" ? SUPPORTED : cmd === "update_check" ? offer : null);
  render(createElement(AppUpdateBanner));
  await act(async () => { requestUpdateCheck(); });
  fireEvent.click(await screen.findByRole("button", { name: "Later" }));
  expect(screen.queryByRole("button", { name: "Update and restart" })).toBeNull();
  await act(async () => { requestUpdateCheck(); });
  expect(await screen.findByRole("button", { name: "Update and restart" })).toBeTruthy();
});

it("does not check when the organization manages updates, and says so", async () => {
  m.policy = { kind: "ok", policy: { updateNotices: false } };
  m.invoke.mockImplementation(async (cmd: string) => cmd === "update_support" ? SUPPORTED : null);
  render(createElement(AppUpdateBanner));
  await act(async () => { requestUpdateCheck(); });
  expect(await screen.findByText("Updates for V19 are handled by your organization.")).toBeTruthy();
  expect(m.invoke).not.toHaveBeenCalledWith("update_check", expect.anything());
});

it("puts Check for Updates… in the app menu and the Help menu", () => {
  const menu = readFileSync("desktop/src-tauri/src/menu.rs", "utf8");
  expect(menu).toContain('"menu_check_updates"');
  expect(menu).toContain('"menu_help_check_updates"');
  expect(menu).toMatch(/"menu_check_updates" \| "menu_help_check_updates" => emit\(app, "check_updates"\)/);
  expect(readFileSync("desktop/src/lib/useNativeMenuActions.ts", "utf8")).toContain('payload === "check_updates"');
});

it("answers on the sign-in screen too, where the workspace notice isn't shown", async () => {
  m.invoke.mockImplementation(async (cmd: string) => cmd === "update_support" ? SUPPORTED : null);
  render(createElement(FloatingAppUpdateNotice));
  await act(async () => { requestUpdateCheck(); });
  expect(await screen.findByText(/^You're up to date \(version 0\.1\.35\)/)).toBeTruthy();
});

it("shows only one notice when the workspace has its own", async () => {
  m.invoke.mockImplementation(async (cmd: string) => cmd === "update_support" ? SUPPORTED : null);
  render(createElement("div", null, createElement(FloatingAppUpdateNotice), createElement(AppUpdateBanner)));
  await act(async () => { requestUpdateCheck(); });
  expect(await screen.findAllByText(/^You're up to date/)).toHaveLength(1);
  expect(m.invoke.mock.calls.filter(([cmd]) => cmd === "update_check")).toHaveLength(1);
});

it("says it is checking, not that the organization manages updates, while organization settings load", async () => {
  m.policy = null;
  m.invoke.mockImplementation(async (cmd: string) => cmd === "update_support" ? SUPPORTED : null);
  render(createElement(AppUpdateBanner));
  await act(async () => { requestUpdateCheck(); });
  expect(screen.getByText("Checking for updates…")).toBeTruthy();
  expect(screen.queryByText("Updates for V19 are handled by your organization.")).toBeNull();
});

it("reports a failure when the person asks during a background check that then fails", async () => {
  let fail: (reason: string) => void = () => {};
  m.invoke.mockImplementation(async (cmd: string) => cmd === "update_support" ? SUPPORTED : cmd === "update_check" ? new Promise((_, reject) => { fail = reject; }) : null);
  render(createElement(AppUpdateBanner));
  await act(async () => { void checkForUpdate("update", true); await Promise.resolve(); await Promise.resolve(); });
  await act(async () => { requestUpdateCheck(); });
  expect(screen.getByText("Checking for updates…")).toBeTruthy();
  await act(async () => { fail("update_check_failed"); });
  expect(await screen.findByText(/couldn't reach the update service/)).toBeTruthy();
});

it("Settings shows a fresh up-to-date result with the time of each check", async () => {
  m.invoke.mockImplementation(async (cmd: string) => cmd === "update_support" ? SUPPORTED : null);
  render(createElement(AppUpdateSettings));
  fireEvent.click(await screen.findByRole("button", { name: "Check for updates" }));
  expect(await screen.findByText("Checking for updates…")).toBeTruthy();
  expect(await screen.findByText(/^You're up to date \(version 0\.1\.35\)\. Checked at /)).toBeTruthy();
});
