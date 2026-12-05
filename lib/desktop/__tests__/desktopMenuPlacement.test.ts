/** @vitest-environment jsdom */
import {createElement} from "react";
import {cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";

const {openCockpitPage} = vi.hoisted(() => ({openCockpitPage: vi.fn(async (_path: string) => undefined)}));
vi.mock("../../../desktop/src/lib/cockpitLinks", () => ({openCockpitPage, cockpitUrl: (p: string) => p}));
import {MENU_ADMIN, MENU_COCKPIT, Sidebar, TAB_ROW_LABELS} from "../../../desktop/src/components/Sidebar";
import {WORKSPACE_TABS} from "../../../desktop/src/components/TopBar";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("lists nothing that is already a tab", () => {
  const menu = [...MENU_ADMIN.map(i => i.label), ...MENU_COCKPIT.map(i => i.label)];
  for (const tab of [...TAB_ROW_LABELS, ...WORKSPACE_TABS.map(t => t.label)]) expect(menu).not.toContain(tab);
});

it("opens the exact Settings section and closes", () => {
  const onOpenSettings = vi.fn(), onClose = vi.fn();
  render(createElement(Sidebar, {open: true, onClose, onOpenSettings, onOpenDocs: vi.fn()}));
  const admin = screen.getByRole("navigation", {name: "Workspace admin"});
  fireEvent.click(within(admin).getByRole("button", {name: "Environments"}));
  expect(onOpenSettings).toHaveBeenCalledWith("environments");
  expect(onClose).toHaveBeenCalled();
});

it("opens cockpit-only pages in the browser", () => {
  render(createElement(Sidebar, {open: true, onClose: vi.fn()}));
  fireEvent.click(screen.getByRole("button", {name: "Governance (opens in your browser)"}));
  expect(openCockpitPage).toHaveBeenCalledWith("/control/governance");
  expect(screen.queryByRole("navigation", {name: "Workspace admin"})).toBeNull();
});
