// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemberStartCard } from "../../../desktop/src/components/home/MemberStartCard";
import { memberStart } from "../../onboarding/memberStart";

vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn(async () => undefined) }));

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); });

const approver = memberStart({ role: "security_reviewer", canApproveProduction: false, approverGroup: null, ownerName: "Dana Reyes", setup: { done: 2, total: 4 } })!;

it("tells an invited approver what their role does, where they stand on Production and where to start", async () => {
  const onOpenDeployments = vi.fn();
  const openInCockpit = vi.fn(async () => true);
  render(createElement(MemberStartCard, { workspace: "ws_one", onOpenDeployments, read: async () => approver, openInCockpit }));
  await screen.findByRole("heading", { name: "You joined as an Approver" });
  expect(screen.getByText(/^You cannot approve Production yet\. Dana Reyes adds you/)).toBeTruthy();
  expect(screen.getByText(/still being set up \(2 of 4 steps done\)/)).toBeTruthy();
  expect(screen.getByText("Approve or reject agent actions")).toBeTruthy();
  expect(screen.getByText("Start deployments or change code")).toBeTruthy();
  const first = screen.getByRole("button", { name: "Open Approvals" });
  expect(first.className).toBe("studio-home-setup-primary");
  fireEvent.click(first);
  expect(onOpenDeployments).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Open the audit log ↗" }));
  await vi.waitFor(() => expect(openInCockpit).toHaveBeenCalledWith("/control/audit-security"));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("says so when the cockpit could not be opened", async () => {
  render(createElement(MemberStartCard, { workspace: "ws_two", onOpenDeployments: vi.fn(), read: async () => approver, openInCockpit: async () => false }));
  fireEvent.click(await screen.findByRole("button", { name: "Open the audit log ↗" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/could not be opened/);
});

it("shows nothing for owners and admins, or when the read fails", async () => {
  const read = vi.fn(async () => null);
  const { container } = render(createElement(MemberStartCard, { workspace: "ws_three", onOpenDeployments: vi.fn(), read }));
  await vi.waitFor(() => expect(read).toHaveBeenCalled());
  expect(container.innerHTML).toBe("");
  cleanup();
  const failing = render(createElement(MemberStartCard, { workspace: "ws_three", onOpenDeployments: vi.fn(), read: async () => { throw new Error("down"); } }));
  await new Promise(r => setTimeout(r, 10));
  expect(failing.container.innerHTML).toBe("");
});

it("stays hidden for this workspace once hidden, and is not read again", async () => {
  render(createElement(MemberStartCard, { workspace: "ws_four", onOpenDeployments: vi.fn(), read: async () => approver }));
  fireEvent.click(await screen.findByRole("button", { name: "Hide" }));
  expect(screen.queryByRole("heading", { name: "You joined as an Approver" })).toBeNull();
  cleanup();
  const read = vi.fn(async () => approver);
  render(createElement(MemberStartCard, { workspace: "ws_four", onOpenDeployments: vi.fn(), read }));
  await new Promise(r => setTimeout(r, 10));
  expect(read).not.toHaveBeenCalled();
});
