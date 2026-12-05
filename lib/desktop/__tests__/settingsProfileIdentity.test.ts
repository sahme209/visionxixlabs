/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
const f = vi.hoisted(() => ({ providers: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/preferences", () => ({ readDesktopPreferences: async () => ({ theme: "dark" }), writeDesktopPreferences: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: new Proxy({ config: {}, getContextRevision: () => 0, subscribeContext: () => () => {}, listIdentityProviders: f.providers }, {
  get: (target, key) => key in target ? target[key as keyof typeof target] : async () => ({ ok: false, error: "unavailable" }),
}) }));
import { SettingsView } from "../../../desktop/src/views/SettingsView";
const access = { allowed: true, code: "active", title: "Active", message: "", planTier: "team", billingStatus: "active", accessRequestPath: "/", pricingPath: "/" };
const identity = (role: string) => ({ kind: "desktop_session", organizationId: "ws_1", workspaceName: "Acme", displayName: "Dana", email: "dana@acme.test", role, capabilities: [], access }) as never;
const provider = (status: string) => ({ id: `p_${status}`, protocol: "oidc", status, issuerOrEntityId: `https://${status}.idp.test`, managedDomains: ["acme.test"], requireMfaClaim: true, revokedAt: null, enforceSso: false });
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });
afterEach(cleanup);

function open(label: "profile" | "identity") {
  fireEvent.click(screen.getByRole("button", { name: `Review ${label}` }));
}

it("shows who is signed in with role and workspace name, keeping the ID separate", async () => {
  f.providers.mockResolvedValue({ ok: true, data: { providers: [] } });
  render(createElement(SettingsView, { identity: identity("security_reviewer") }));
  open("profile");
  expect(await screen.findByText("Signed in as")).toBeTruthy();
  expect(screen.getByText("Security reviewer")).toBeTruthy();
  expect(screen.getAllByText("Acme").length).toBeGreaterThan(0);
  expect(screen.getByText("Workspace ID")).toBeTruthy();
  expect(screen.getByText("Your browser")).toBeTruthy();
});

it("names each identity provider status in words with a colour, and hides Revoke from non-admins", async () => {
  f.providers.mockResolvedValue({ ok: true, data: { providers: [provider("pending"), provider("active"), provider("needs_attention")] } });
  render(createElement(SettingsView, { identity: identity("read_only") }));
  open("identity");
  expect(await screen.findByText("Setup not finished")).toBeTruthy();
  expect(screen.getByText("Active").className).toMatch(/emerald/);
  expect(screen.getByText("Needs attention").className).toMatch(/rose/);
  expect(screen.getByText("Setup not finished").className).toMatch(/amber/);
  expect(screen.getAllByText("acme.test · MFA required").length).toBe(3);
  expect(screen.queryByRole("button", { name: /Revoke/ })).toBeNull();
});

it("puts a failed provider read inside the list with Try again", async () => {
  f.providers.mockResolvedValueOnce({ ok: false, error: "unavailable" }).mockResolvedValue({ ok: true, data: { providers: [] } });
  render(createElement(SettingsView, { identity: identity("owner") }));
  open("identity");
  const alert = await screen.findByRole("alert");
  expect(within(alert).getByText("Couldn't check identity providers")).toBeTruthy();
  expect(within(alert).getByText(/Sign-in keeps working as it was\.$/)).toBeTruthy();
  fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(f.providers).toHaveBeenCalledTimes(2));
  expect(await screen.findByText("No identity provider yet")).toBeTruthy();
});
