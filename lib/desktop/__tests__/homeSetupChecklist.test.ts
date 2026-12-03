// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SetupChecklist, type SetupState } from "../../../desktop/src/components/home/SetupChecklist";

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); });

const state = (partial: Partial<SetupState>): SetupState => ({ github: false, environments: false, deploy: false, approver: false, ...partial });

it("lists unfinished steps first, in order, moves finished ones to the bottom and points the primary action at the next unfinished step", async () => {
  const onOpen = vi.fn();
  render(createElement(SetupChecklist, { workspace: "ws_one", onOpen, read: async () => state({ github: true }) }));
  await screen.findByRole("heading", { name: "Get set up" });
  expect(screen.getByText(/1 of 4 done/)).toBeTruthy();
  expect(screen.getAllByRole("heading", { level: 3 }).map(h => h.textContent)).toEqual(["See it work first: a sample deploy in 2 minutes", "Create environments", "Deploy once", "Add an approver", "Connect GitHub (done)"]);
  expect(screen.queryByRole("button", { name: "Connect GitHub" })).toBeNull();
  const next = screen.getByRole("button", { name: "Create environments" });
  expect(next.className).toBe("studio-home-setup-primary");
  fireEvent.click(next);
  expect(onOpen).toHaveBeenCalledWith("environments");
  fireEvent.click(screen.getByRole("button", { name: "Invite a teammate" }));
  expect(onOpen).toHaveBeenLastCalledWith("permissions");
});

it("never shows an unchecked step as done and hides itself once everything is done", async () => {
  const { unmount } = render(createElement(SetupChecklist, { workspace: "ws_two", onOpen: vi.fn(), read: async () => ({ github: null, environments: null, deploy: null, approver: null }) }));
  await screen.findByText(/0 of 4 done/);
  unmount();
  render(createElement(SetupChecklist, { workspace: "ws_two", onOpen: vi.fn(), read: async () => state({ github: true, environments: true, deploy: true, approver: true }) }));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(screen.queryByRole("heading", { name: "Get set up" })).toBeNull();
});

it("remembers Hide for that workspace only and stops reading", async () => {
  const read = vi.fn(async () => state({}));
  const first = render(createElement(SetupChecklist, { workspace: "ws_three", onOpen: vi.fn(), read }));
  fireEvent.click(await screen.findByRole("button", { name: "Hide" }));
  expect(screen.queryByRole("heading", { name: "Get set up" })).toBeNull();
  first.unmount();
  read.mockClear();
  render(createElement(SetupChecklist, { workspace: "ws_three", onOpen: vi.fn(), read }));
  expect(read).not.toHaveBeenCalled();
  cleanup();
  render(createElement(SetupChecklist, { workspace: "ws_other", onOpen: vi.fn(), read }));
  await screen.findByRole("heading", { name: "Get set up" });
});

it("opens the sample first deploy inline without changing any step", async () => {
  render(createElement(SetupChecklist, { workspace: "ws_sample", onOpen: vi.fn(), read: async () => state({}) }));
  await screen.findByRole("heading", { name: "Get set up" });
  const open = screen.getByRole("button", { name: "Try the sample deploy" });
  expect(open.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(open);
  expect(screen.getByRole("button", { name: "Close sample" }).getAttribute("aria-expanded")).toBe("true");
  await screen.findByText("Step 1 of 6");
  expect(screen.getByText(/0 of 4 done/)).toBeTruthy();
});
