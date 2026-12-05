/** @vitest-environment jsdom */
import {createElement} from "react";
import {afterEach, expect, it, vi} from "vitest";
import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {TopBar} from "../../../desktop/src/components/TopBar";
import type {VerifiedDesktopIdentity} from "../../../desktop/src/lib/desktopClient";
afterEach(cleanup);
const identity = {kind: "desktop_session", userId: "u", organizationId: "ws", role: "owner", displayName: "Sam Owner", capabilities: [],
  access: {allowed: true, code: "active", title: "Active", message: "", planTier: "test", billingStatus: "active", accessRequestPath: "/a", pricingPath: "/p"}} as unknown as VerifiedDesktopIdentity;

it("opens a real account menu in the top bar with settings, help, command menu and sign out", () => {
  const onNavigate = vi.fn(), onOpenCommands = vi.fn(), onSignOut = vi.fn();
  render(createElement(TopBar, {activeView: "agent", onNavigate, identity, onOpenCommands, onSignOut}));
  const summary = screen.getByLabelText("Workspace access: active");
  expect(summary.textContent).toBe("SO");
  const menu = summary.closest("details")!;
  expect(menu.open).toBe(false);
  fireEvent.click(summary);
  menu.open = true;
  fireEvent.click(screen.getByRole("button", {name: "Account settings"}));
  expect(onNavigate).toHaveBeenLastCalledWith("settings");
  expect(menu.open).toBe(false);
  menu.open = true;
  fireEvent.click(screen.getByRole("button", {name: "Help and docs"}));
  expect(onNavigate).toHaveBeenLastCalledWith("docs");
  menu.open = true;
  fireEvent.click(screen.getByRole("button", {name: "Command menu"}));
  expect(onOpenCommands).toHaveBeenCalledOnce();
  menu.open = true;
  fireEvent.click(screen.getByRole("button", {name: "Sign out"}));
  expect(onSignOut).toHaveBeenCalledOnce();
});
