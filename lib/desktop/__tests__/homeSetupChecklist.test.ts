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
  const inviteApprover = vi.fn(async () => false);
  render(createElement(SetupChecklist, { workspace: "ws_one", onOpen, read: async () => state({ github: true }), inviteApprover }));
  await screen.findByRole("heading", { name: "Get set up" });
  expect(screen.getByText(/1 of 4 done/)).toBeTruthy();
  expect(screen.getAllByRole("heading", { level: 3 }).map(h => h.textContent)).toEqual(["See it work first: three sample scenarios", "Create environments", "Deploy once", "Add an approver", "Connect GitHub (done)"]);
  expect(screen.queryByRole("button", { name: "Connect GitHub" })).toBeNull();
  expect(screen.getByRole("button", { name: "Create Staging and Production" }).className).toBe("studio-home-setup-primary");
  fireEvent.click(screen.getByRole("button", { name: "Set up myself" }));
  expect(onOpen).toHaveBeenCalledWith("environments");
  // The browser hand-off could not be made, so it falls back to Settings.
  fireEvent.click(screen.getByRole("button", { name: "Invite an approver" }));
  await vi.waitFor(() => expect(onOpen).toHaveBeenLastCalledWith("permissions"));
  expect(inviteApprover).toHaveBeenCalledWith("ws_one");
});

it("opens the invite with the Approver role in the browser and stays on Home when that works", async () => {
  const onOpen = vi.fn();
  const inviteApprover = vi.fn(async () => true);
  render(createElement(SetupChecklist, { workspace: "ws_inv", onOpen, read: async () => state({ github: true, environments: true, deploy: true }), inviteApprover }));
  fireEvent.click(await screen.findByRole("button", { name: "Invite an approver" }));
  await vi.waitFor(() => expect(inviteApprover).toHaveBeenCalledWith("ws_inv"));
  expect(onOpen).not.toHaveBeenCalled();
});

it("offers an owner 'Let <name> approve Production' for someone who joined as an approver, then reads the steps again", async () => {
  let allowed = false;
  const read = vi.fn(async () => ({ ...state({ github: true, environments: true, deploy: true, approver: allowed }), approverCandidates: [{ userId: "u_morgan", name: "Morgan Lee" }], canLetApprove: true }));
  const letApprove = vi.fn(async () => { allowed = true; return { ok: true }; });
  render(createElement(SetupChecklist, { workspace: "ws_let", onOpen: vi.fn(), read, letApprove, inviteApprover: vi.fn(async () => true) }));
  const button = await screen.findByRole("button", { name: "Let Morgan Lee approve Production" });
  expect(button.className).toBe("studio-home-setup-primary");
  expect(screen.getByRole("button", { name: "Invite an approver" }).className).toBe("studio-home-setup-link");
  fireEvent.click(button);
  await vi.waitFor(() => expect(letApprove).toHaveBeenCalledWith("u_morgan"));
  // Every step is done now, so the checklist hides itself.
  await vi.waitFor(() => expect(screen.queryByRole("heading", { name: "Get set up" })).toBeNull());
  expect(read).toHaveBeenCalledTimes(2);
});

it("says why letting someone approve was refused, and offers it only to an owner", async () => {
  const letApprove = vi.fn(async () => ({ ok: false, error: "governance_configuration_mutation_unavailable" }));
  const candidates = [{ userId: "u_morgan", name: "Morgan Lee" }];
  const { unmount } = render(createElement(SetupChecklist, { workspace: "ws_ref", onOpen: vi.fn(), read: async () => ({ ...state({ github: true, environments: true, deploy: true }), approverCandidates: candidates, canLetApprove: true }), letApprove }));
  fireEvent.click(await screen.findByRole("button", { name: "Let Morgan Lee approve Production" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/paused while Governance/);
  unmount();
  render(createElement(SetupChecklist, { workspace: "ws_admin", onOpen: vi.fn(), read: async () => ({ ...state({ github: true, environments: true, deploy: true }), approverCandidates: candidates }) }));
  await screen.findByRole("button", { name: "Invite an approver" });
  expect(screen.queryByRole("button", { name: /approve Production/ })).toBeNull();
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
  await screen.findByText(/Step 1 of 6/);
  expect(screen.getByText(/0 of 4 done/)).toBeTruthy();
});

it("creates Staging and Production in one click, then reads the steps again", async () => {
  let created = false;
  const read = vi.fn(async () => state({ github: true, environments: created }));
  const createStarter = vi.fn(async () => { created = true; return { ok: true as const }; });
  render(createElement(SetupChecklist, { workspace: "ws_env", onOpen: vi.fn(), read, createStarter }));
  fireEvent.click(await screen.findByRole("button", { name: "Create Staging and Production" }));
  await screen.findByText(/2 of 4 done/);
  expect(createStarter).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
});

it("says which part did not happen when creating environments is refused, and offers no quick create when the count is unknown", async () => {
  const createStarter = async () => ({ ok: false as const, message: "Production was created, but its approval rule could not be set. Set it in Environments before deploying." });
  const { unmount } = render(createElement(SetupChecklist, { workspace: "ws_env2", onOpen: vi.fn(), read: async () => state({}), createStarter }));
  fireEvent.click(await screen.findByRole("button", { name: "Create Staging and Production" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/approval rule could not be set/);
  unmount();
  render(createElement(SetupChecklist, { workspace: "ws_env3", onOpen: vi.fn(), read: async () => state({ environments: null }) }));
  await screen.findByRole("heading", { name: "Get set up" });
  expect(screen.queryByRole("button", { name: "Create Staging and Production" })).toBeNull();
  expect(screen.getByRole("button", { name: "Create environments" })).toBeTruthy();
});

it("shows what the workspace records say under each step, the same summaries as the cockpit setup guide", async () => {
  render(createElement(SetupChecklist, { workspace: "ws_notes", onOpen: vi.fn(), read: async () => ({ ...state({ github: true }), notes: { github: "GitHub connected as acme, selected repositories.", approver: "An owner or admin invitation is waiting to be accepted. This step is done once someone accepts." } }) }));
  await screen.findByRole("heading", { name: "Get set up" });
  expect(screen.getByText("GitHub connected as acme, selected repositories.")).toBeTruthy();
  expect(screen.getByText(/invitation is waiting to be accepted/)).toBeTruthy();
  // A pending invite is not an approver: the step stays to do.
  expect(screen.getByRole("button", { name: "Invite an approver" })).toBeTruthy();
});

it("keeps one primary action: the sample is secondary while a real step is open", async () => {
  render(createElement(SetupChecklist, { workspace: "ws_primary", onOpen: vi.fn(), read: async () => state({ github: true, environments: true }) }));
  await screen.findByRole("heading", { name: "Get set up" });
  expect(screen.getByRole("button", { name: "Try the sample deploy" }).className).toBe("studio-home-setup-secondary");
  expect(document.querySelectorAll(".studio-home-setup-primary")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Open Deploy" }).className).toBe("studio-home-setup-primary");
});
