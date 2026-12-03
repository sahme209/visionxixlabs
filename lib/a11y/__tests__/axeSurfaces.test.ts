/** @vitest-environment jsdom */
/**
 * Automated WCAG 2.2 A/AA checks (axe-core) for keyboard-first surfaces on
 * the website, the V19 cockpit and the desktop app. Runs in the required
 * Test CI job on every pull request.
 */
import {createElement} from "react";
import {act,cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {axeViolations} from "../axeCheck";

const push = vi.fn();
let pathname = "/control/runs";
vi.mock("next/navigation", () => ({useRouter: () => ({push, replace: vi.fn(), prefetch: vi.fn()}), usePathname: () => pathname}));
vi.mock("next-auth/react", () => ({signOut: vi.fn()}));
vi.mock("next/image", () => ({default: (props: Record<string, unknown>) => createElement("img", {alt: props.alt as string, src: String(props.src)})}));

beforeEach(() => {
  push.mockReset(); window.localStorage.clear();
  // app/layout.tsx and desktop/index.html provide these on the real pages.
  document.documentElement.lang = "en"; document.title = "V19";
});
afterEach(cleanup);

it("the checker reports real violations (guards against a silent no-op)", async () => {
  render(createElement("main", null, createElement("button", {type: "button"}), createElement("input", {type: "text"})));
  const violations = await axeViolations();
  expect(violations.some(v => v.startsWith("button-name"))).toBe(true);
  expect(violations.some(v => v.startsWith("label"))).toBe(true);
});

it("website command palette has no axe violations when open", async () => {
  pathname = "/";
  const {CommandPalette} = await import("@/components/CommandPalette");
  render(createElement("main", null, createElement(CommandPalette)));
  fireEvent.keyDown(window, {key: "k", metaKey: true, ctrlKey: true});
  expect(await screen.findByRole("combobox", {name: "Search the site"})).toBeTruthy();
  expect(await axeViolations()).toEqual([]);
  pathname = "/control/runs";
});

it("cockpit shell and its command menu have no axe violations", async () => {
  const {CockpitShell} = await import("@/components/cockpit/CockpitShell");
  render(createElement(CockpitShell, {email: "owner@example.test", workspace: "Example", roles: ["owner"]}, createElement("h1", null, "Runs")));
  expect(await axeViolations()).toEqual([]);
  fireEvent.keyDown(window, {key: "k", ctrlKey: true});
  expect(await screen.findByRole("combobox", {name: "Search cockpit commands"})).toBeTruthy();
  expect(await axeViolations()).toEqual([]);
});

it("cockpit keyboard shortcuts sheet has no axe violations", async () => {
  const {CockpitShell} = await import("@/components/cockpit/CockpitShell");
  render(createElement(CockpitShell, {email: "owner@example.test"}, createElement("h1", null, "Runs")));
  fireEvent.keyDown(document.body, {key: "?"});
  expect(await screen.findByRole("dialog", {name: "Keyboard shortcuts"})).toBeTruthy();
  expect(await axeViolations()).toEqual([]);
});

it("desktop command menu has no axe violations", async () => {
  const {WorkspaceCommands} = await import("../../../desktop/src/components/WorkspaceCommands");
  render(createElement("main", null, createElement(WorkspaceCommands, {open: true, onOpenChange: vi.fn(), onNavigate: vi.fn()})));
  await act(async () => {});
  expect(await axeViolations()).toEqual([]);
});

it("accessibility statement page has no axe violations", async () => {
  vi.doMock("@/components/Navigation", () => ({Navigation: () => createElement("nav", {"aria-label": "Main"})}));
  vi.doMock("@/components/Footer", () => ({Footer: () => createElement("footer")}));
  vi.doMock("../../../components/Navigation", () => ({Navigation: () => createElement("nav", {"aria-label": "Main"})}));
  vi.doMock("../../../components/Footer", () => ({Footer: () => createElement("footer")}));
  const {default: AccessibilityPage} = await import("@/app/accessibility/page");
  render(createElement(AccessibilityPage));
  expect(screen.getByRole("heading", {level: 1, name: "Accessibility"})).toBeTruthy();
  expect(await axeViolations()).toEqual([]);
});
