/** @vitest-environment jsdom */
import {createElement} from "react";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {act,cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({useRouter: () => ({push}), usePathname: () => "/control"}));
vi.mock("next-auth/react", () => ({signOut: vi.fn()}));
vi.mock("next/image", () => ({default: (props: Record<string, unknown>) => createElement("img", {alt: props.alt as string, src: String(props.src)})}));

import {CockpitShell} from "@/components/cockpit/CockpitShell";
import {COCKPIT_NAV_ITEMS} from "@/components/cockpit/cockpitNavigation";
import {SINGLE_KEY_STORAGE_KEY} from "@/components/cockpit/CockpitCommandMenu";
import {DESKTOP_VIEW_SHORTCUTS} from "../../../desktop/src/lib/customerNavigation";
import {customerViewForMenuAction} from "../../../desktop/src/lib/useNativeMenuActions";
import {ACCESSIBILITY_CRITERIA,ACCESSIBILITY_SHORTCUTS} from "../accessibilityStatement";

const root = join(__dirname, "../../..");
const shell = () => render(createElement(CockpitShell, {email: "owner@example.test"}, createElement("h1", null, "Overview")));
beforeEach(() => { push.mockReset(); window.localStorage.clear(); });
afterEach(cleanup);

describe("cockpit keyboard navigation", () => {
  it("every go-to letter is unique and every sidebar destination is in the command menu", () => {
    const keys = COCKPIT_NAV_ITEMS.flatMap(item => item.goKey ? [item.goKey] : []);
    expect(new Set(keys).size).toBe(keys.length);
    shell();
    fireEvent.keyDown(window, {key: "k", metaKey: true});
    for (const item of COCKPIT_NAV_ITEMS) expect(screen.getByRole("option", {name: new RegExp(`^Go to ${item.label.replace(/[&]/g, "\\&")}`)})).toBeTruthy();
  });

  it("g then a letter navigates, and never while typing", () => {
    shell();
    fireEvent.keyDown(document.body, {key: "g"});
    fireEvent.keyDown(document.body, {key: "r"});
    expect(push).toHaveBeenCalledExactlyOnceWith("/control/runs");
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, {key: "g"});
    fireEvent.keyDown(input, {key: "m"});
    expect(push).toHaveBeenCalledTimes(1);
    input.remove();
  });

  it("single-key shortcuts can be turned off and the choice is remembered (WCAG 2.1.4)", () => {
    shell();
    fireEvent.keyDown(document.body, {key: "?"});
    const toggle = screen.getByRole("checkbox", {name: /single-key shortcuts/i}) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    expect(window.localStorage.getItem(SINGLE_KEY_STORAGE_KEY)).toBe("off");
    fireEvent.keyDown(screen.getByRole("dialog", {name: "Keyboard shortcuts"}), {key: "Escape"});
    fireEvent.keyDown(document.body, {key: "g"});
    fireEvent.keyDown(document.body, {key: "r"});
    fireEvent.keyDown(document.body, {key: "?"});
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    // ⌘K still works and offers the shortcuts list.
    fireEvent.keyDown(window, {key: "k", ctrlKey: true});
    expect(screen.getByRole("option", {name: /Show keyboard shortcuts/})).toBeTruthy();
  });

  it("command menu supports search, arrows, Enter and returns focus on Escape", () => {
    shell();
    const opener = screen.getAllByRole("button", {name: "Search and commands"})[0];
    opener.focus();
    fireEvent.click(opener);
    const field = screen.getByRole("combobox", {name: "Search cockpit commands"});
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, {target: {value: "billing"}});
    expect(field.getAttribute("aria-activedescendant")).toBe("cockpit-command-/control/usage-billing");
    fireEvent.keyDown(field, {key: "Escape"});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
    fireEvent.click(opener);
    const again = screen.getByRole("combobox");
    fireEvent.change(again, {target: {value: "members"}});
    fireEvent.keyDown(again, {key: "Enter"});
    expect(push).toHaveBeenCalledExactlyOnceWith("/control/members");
  });

  it("offers a visible skip link to the main content", () => {
    shell();
    const skip = screen.getByRole("link", {name: "Skip to content"});
    expect(skip.getAttribute("href")).toBe("#cockpit-content");
    expect(document.getElementById("cockpit-content")?.tagName).toBe("MAIN");
  });
});

describe("desktop shortcuts", () => {
  const menu = readFileSync(join(root, "desktop/src-tauri/src/menu.rs"), "utf8");
  it("native View menu accelerators match the command menu hints", () => {
    const declared = [...menu.matchAll(/MenuItem::with_id\(\s*app,\s*"(menu_view_\w+)",\s*"[^"]+",\s*true,\s*Some\("CmdOrCtrl\+(\d)"\),?\s*\)/g)];
    const routed = new Map([...menu.matchAll(/"(menu_view_\w+)" => emit\(app, "(view:[\w-]+)"\)/g)].map(m => [m[1], m[2]]));
    const fromMenu = Object.fromEntries(declared.map(([, id, key]) => [customerViewForMenuAction(routed.get(id)), key]));
    const expected = Object.fromEntries(Object.entries(DESKTOP_VIEW_SHORTCUTS).filter(([, key]) => key !== ","));
    expect(fromMenu).toEqual(expected);
    expect(declared).toHaveLength(8);
    expect(menu).toMatch(/"menu_open_settings",[\s\S]{0,80}Some\("CmdOrCtrl\+,"\)/);
  });
  it("uses the customer-facing Runbooks name in the native menu", () => {
    expect(menu).not.toContain("Saved Tasks");
    expect(menu).toContain('"Runbooks"');
  });
});

describe("accessibility statement honesty", () => {
  const page = readFileSync(join(root, "app/accessibility/page.tsx"), "utf8");
  const text = JSON.stringify(ACCESSIBILITY_CRITERIA) + JSON.stringify(ACCESSIBILITY_SHORTCUTS) + page;
  it("reports partial conformance as a self-assessment and makes no certification claims", () => {
    expect(page).toContain("partially conforms");
    expect(page).toContain("self-assessment");
    expect(text).not.toMatch(/SOC ?2|fully conform|certified|guarantee/i);
  });
  it("lists the shortcuts that the product actually ships", () => {
    const listed = ACCESSIBILITY_SHORTCUTS.flatMap(group => group.shortcuts.map(([keys]) => keys)).join(" ");
    for (const item of COCKPIT_NAV_ITEMS.filter(item => ["o", "r", "m", "u"].includes(item.goKey ?? ""))) expect(listed).toContain(item.goKey!);
    expect(listed).toContain("⌘1 – ⌘8");
    expect(Object.values(DESKTOP_VIEW_SHORTCUTS).filter(key => /\d/.test(key))).toHaveLength(8);
  });
  it("only claims Supports for criteria with an automated or structural check", () => {
    const supported = ACCESSIBILITY_CRITERIA.filter(row => row.status === "Supports").map(row => row.id).sort();
    expect(supported).toEqual(["2.1.2", "2.1.4", "2.4.1", "2.4.7", "3.2.6", "3.3.8"]);
  });
});

it("ignores composed input so IME users are never navigated away", async () => {
  shell();
  await act(async () => {});
  fireEvent.keyDown(document.body, {key: "g", isComposing: true});
  fireEvent.keyDown(document.body, {key: "r"});
  expect(push).not.toHaveBeenCalled();
});
