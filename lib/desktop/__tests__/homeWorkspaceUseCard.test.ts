// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceUseCard } from "../../../desktop/src/components/home/WorkspaceUseCard";
import { parseDesktopIdentityResponse } from "../../../desktop/src/lib/desktopIdentityResponse";

afterEach(() => { cleanup(); });

it("names a company workspace with the same rules as the sign-up page", async () => {
  const rename = vi.fn(async () => ({ ok: true }));
  render(createElement(WorkspaceUseCard, { rename }));
  screen.getByRole("heading", { name: "Who is this workspace for?" });
  fireEvent.click(screen.getByRole("button", { name: "A company" }));
  fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "A" } });
  fireEvent.submit(screen.getByLabelText("Company name").closest("form")!);
  expect((await screen.findByRole("alert")).textContent).toMatch(/company name/);
  expect(rename).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "  Quarry   Pay " } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(rename).toHaveBeenCalledWith("Quarry Pay"));
});

it("keeps a personal workspace as \"Personal workspace\" and explains a refused save", async () => {
  const rename = vi.fn(async () => ({ ok: false, error: "workspace_admin_required" }));
  render(createElement(WorkspaceUseCard, { rename }));
  fireEvent.click(screen.getByRole("button", { name: "Just me" }));
  await waitFor(() => expect(rename).toHaveBeenCalledWith("Personal workspace"));
  expect((await screen.findByRole("alert")).textContent).toBe("Only owners and admins can name the workspace.");
});

it("accepts the workspaceNamed flag from the service and rejects a malformed one", () => {
  const base = { identity: { kind: "desktop_session", organizationId: "ws_1", workspaceNamed: false }, access: { allowed: true, code: "active", title: "t", message: "m", planTier: "free", billingStatus: "active", accessRequestPath: "/a", pricingPath: "/p" } };
  expect(parseDesktopIdentityResponse(base)?.workspaceNamed).toBe(false);
  expect(parseDesktopIdentityResponse({ ...base, identity: { ...base.identity, workspaceNamed: "no" } })).toBeNull();
});
