/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
const f = vi.hoisted(() => ({ list: vi.fn(), register: vi.fn(), envs: vi.fn(), target: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/preferences", () => ({ readDesktopPreferences: async () => ({ theme: "dark" }), writeDesktopPreferences: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: new Proxy({ config: {}, getContextRevision: () => 0, subscribeContext: () => () => {}, listRepositories: f.list, registerRepository: f.register, listEnvironments: f.envs, getDeploymentTarget: f.target }, {
  get: (target, key) => key in target ? target[key as keyof typeof target] : async () => ({ ok: false, error: "unavailable" }),
}) }));
import { SettingsView } from "../../../desktop/src/views/SettingsView";
const identity = { kind: "desktop_session", organizationId: "ws_1", role: "owner", capabilities: [] } as never;
const repo = { id: "r1", displayName: "acme/widgets", provider: "github", defaultBranch: "main" };
beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);
const show = () => render(createElement(SettingsView, { identity, initialSection: "git" }));

it("shows a failed read inside the list with Try again, then the repositories with readable provider names", async () => {
  f.list.mockResolvedValueOnce({ ok: false, error: "unavailable" }).mockResolvedValue({ ok: true, data: { repositories: [repo] } });
  show();
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Couldn't check repositories");
  fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("acme/widgets")).toBeTruthy();
  expect(screen.getByText("GitHub · default branch main")).toBeTruthy();
  expect(screen.getByText("Repositories · 1")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("won't register a repository twice, and confirms a new one", async () => {
  f.list.mockResolvedValue({ ok: true, data: { repositories: [repo] } });
  f.register.mockResolvedValue({ ok: true, data: {} });
  show();
  await screen.findByText("acme/widgets");
  fireEvent.change(screen.getByPlaceholderText("acme"), { target: { value: "Acme" } });
  fireEvent.change(screen.getByPlaceholderText("widgets"), { target: { value: "Widgets" } });
  expect(screen.getByText("Already registered.")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Register repository" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByPlaceholderText("widgets"), { target: { value: "gadgets" } });
  fireEvent.click(screen.getByRole("button", { name: "Register repository" }));
  await waitFor(() => expect(f.register).toHaveBeenCalledOnce());
  expect((await screen.findByRole("status")).textContent).toContain("Registered Acme/gadgets");
});

it("Agents opens on how the Agent works; connecting a coding agent is its own page", async () => {
  f.list.mockResolvedValue({ ok: true, data: { repositories: [] } });
  render(createElement(SettingsView, { identity, initialSection: "agents" }));
  const pages = screen.getByRole("tablist", { name: "Agents pages" });
  expect(within(pages).getAllByRole("tab").map(tab => tab.textContent)).toEqual(["How the Agent works", "Connect a coding agent"]);
  expect(screen.getByText("Code Review Agent")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Connect your coding agent" })).toBeNull();
  fireEvent.click(within(pages).getByRole("tab", { name: /Connect a coding agent/ }));
  expect(await screen.findByRole("heading", { name: "Connect your coding agent" })).toBeTruthy();
  expect(screen.getByText("Code Review Agent").closest("[hidden]")).not.toBeNull();
});

it("a deploy target read that throws shows Couldn't check with Try again instead of loading forever", async () => {
  f.list.mockResolvedValue({ ok: true, data: { repositories: [] } });
  f.envs.mockResolvedValue({ ok: true, data: { environments: [{ id: "e1", slug: "production", name: "Production", tier: "prod", displayOrder: 1, hasApprovalPolicy: false }] } });
  f.target.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ok: true, data: { target: null } });
  render(createElement(SettingsView, { identity, initialSection: "environments" }));
  fireEvent.click(await screen.findByRole("button", { name: "Configure" }));
  const row = (await screen.findByText("Couldn't check the deploy target")).closest("[role=alert]") as HTMLElement;
  fireEvent.click(within(row).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.queryByText("Couldn't check the deploy target")).toBeNull());
  expect(f.target).toHaveBeenCalledTimes(2);
});
