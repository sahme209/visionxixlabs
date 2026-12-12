/** @vitest-environment jsdom */
import {createElement} from "react";
import {cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
const m = vi.hoisted(() => ({client: {config: {apiBase: "https://visionxixlabs.com"}, listConnectors: vi.fn(), connectorAction: vi.fn()}, open: vi.fn()}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({desktopClient: m.client}));
vi.mock("@tauri-apps/plugin-shell", () => ({open: m.open}));
import {ConnectorMarketplace} from "../../../desktop/src/components/ConnectorMarketplace";

const base = {lastCheck: null, request: null, serverId: null, toolCount: 0, readOnlyToolCount: 0, mode: "reads", state: "not_connected", auth: "oauth"};
const linear = {...base, id: "linear", name: "Linear", publisher: "Linear", category: "work", status: "official", summary: "Find and manage Linear issues.", connection: {kind: "remote", registryName: "app.linear/linear", url: "https://mcp.linear.app/mcp"}};
const zapier = {...base, id: "zapier", name: "Zapier", publisher: "Zapier", category: "business", status: "official", summary: "Run actions in 8,000+ apps.", connection: {kind: "remote", registryName: "com.zapier/mcp", url: "https://mcp.zapier.com/api/v1/connect"}};
const gmail = {...base, id: "gmail", name: "Gmail", publisher: "Google", category: "communication", status: "official", summary: "Read and send Gmail through Zapier.", connection: {kind: "via", via: "zapier"}};
const files = {...base, id: "filesystem", name: "Filesystem", publisher: "MCP project", category: "open_source", status: "community", summary: "Read and write files in folders you choose.", connection: {kind: "local", registryName: "x/fs", packageType: "npm", package: "@modelcontextprotocol/server-filesystem", repositoryUrl: "https://github.com/modelcontextprotocol/servers"}};
const data = (canManage: boolean, over: Record<string, unknown> = {}) => ({ok: true, data: {connectors: [{...linear, ...over}, zapier, gmail, files], custom: [], canManage}});
const show = (props: Partial<Parameters<typeof ConnectorMarketplace>[0]> = {}) => render(createElement(ConnectorMarketplace, {query: "", onOpenSettings() {}, onOpenApps() {}, ...props}));
beforeEach(() => { vi.resetAllMocks(); });
afterEach(cleanup);

it("lists connectors with honest labels and filters by category and search", async () => {
  m.client.listConnectors.mockResolvedValue(data(true));
  const {rerender} = show();
  const grid = within(await screen.findByRole("list", {name: "Connectors"}));
  expect(grid.getAllByText("Official · preview").length).toBe(3);
  expect(grid.getByText("Community")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", {name: /Email & chat/}));
  expect(within(screen.getByRole("list", {name: "Connectors"})).queryByText("Linear")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: /^All/}));
  rerender(createElement(ConnectorMarketplace, {query: "zapier", onOpenSettings() {}, onOpenApps() {}}));
  expect(within(screen.getByRole("list", {name: "Connectors"})).getAllByRole("listitem").map((li) => li.querySelector("strong")?.textContent)).toEqual(["Zapier", "Gmail"]);
});

it("an admin connects through the browser and V19 watches for the sign-in to finish", async () => {
  m.client.listConnectors.mockResolvedValue(data(true));
  m.client.connectorAction.mockResolvedValue({ok: true, data: {status: "sign_in", serverId: "srv_1", authorizationUrl: "https://linear.app/oauth/authorize?state=x"}});
  show();
  await screen.findByRole("list", {name: "Connectors"});
  fireEvent.click(screen.getAllByRole("button", {name: "Connect"})[0]);
  await waitFor(() => expect(m.open).toHaveBeenCalledWith("https://linear.app/oauth/authorize?state=x"));
  expect(m.client.connectorAction).toHaveBeenCalledWith({action: "connect", connectorId: "linear"});
  expect(screen.getByRole("region", {name: "Linear details"})).toBeTruthy();
});

it("an admin can connect with a token and change what the Agent may do", async () => {
  m.client.listConnectors.mockResolvedValue(data(true, {state: "connected", serverId: "srv_1", toolCount: 5, readOnlyToolCount: 3}));
  m.client.connectorAction.mockResolvedValue({ok: true, data: {mode: "ask"}});
  show();
  fireEvent.click(await screen.findByRole("button", {name: "Manage"}));
  const panel = within(screen.getByRole("region", {name: "Linear details"}));
  expect(panel.getByText("5 (3 read-only)")).toBeTruthy();
  fireEvent.change(panel.getByRole("combobox", {name: /What the Agent may do/}), {target: {value: "ask"}});
  await waitFor(() => expect(m.client.connectorAction).toHaveBeenCalledWith({action: "set_mode", key: "linear", mode: "ask"}));
  fireEvent.click(panel.getByRole("button", {name: "Use an API token instead"}));
  fireEvent.change(panel.getByPlaceholderText("Paste token"), {target: {value: "lin_api_123456789"}});
  m.client.connectorAction.mockResolvedValue({ok: true, data: {status: "connected", serverId: "srv_1", tools: 5, readOnlyTools: 3}});
  fireEvent.click(panel.getByRole("button", {name: "Connect with token"}));
  await waitFor(() => expect(m.client.connectorAction).toHaveBeenCalledWith({action: "connect", connectorId: "linear", token: "lin_api_123456789"}));
});

it("members can't connect but can ask an admin, and see community servers aren't run in the cloud", async () => {
  m.client.listConnectors.mockResolvedValue(data(false));
  m.client.connectorAction.mockResolvedValue({ok: true, data: {}});
  show();
  await screen.findByRole("list", {name: "Connectors"});
  expect(screen.queryByRole("button", {name: "Connect"})).toBeNull();
  expect(screen.queryByRole("button", {name: /Add by address/})).toBeNull();
  fireEvent.click(screen.getAllByRole("button", {name: "Ask an admin"})[0]);
  const panel = within(screen.getByRole("region", {name: "Linear details"}));
  expect((panel.getByRole("combobox", {name: /What the Agent may do/}) as HTMLSelectElement).disabled).toBe(true);
  fireEvent.change(panel.getByPlaceholderText(/Read Jira tickets/), {target: {value: "triage"}});
  fireEvent.click(panel.getByRole("button", {name: "Ask an admin"}));
  await waitFor(() => expect(m.client.connectorAction).toHaveBeenCalledWith({action: "request", connectorId: "linear", note: "triage"}));
  fireEvent.click(screen.getByRole("button", {name: /Filesystem/}));
  expect(within(screen.getByRole("region", {name: "Filesystem details"})).getByText(/cloud Agent can't use it yet/)).toBeTruthy();
});

it("shows a retry when connectors can't be read", async () => {
  m.client.listConnectors.mockResolvedValue({ok: false, error: "connectors_unavailable"});
  show();
  expect(await screen.findByText(/Connectors couldn't be reached/)).toBeTruthy();
  expect(screen.getByRole("button", {name: "Retry"})).toBeTruthy();
});

it("puts a broken connection on top under Needs you, with the button that fixes it", async () => {
  m.client.listConnectors.mockResolvedValue(data(true, {state: "needs_reconnect", serverId: "srv_1", lastCheck: {at: "2026-12-07T09:00:00Z", outcome: "unreachable", detail: null}}));
  m.client.connectorAction.mockResolvedValue({ok: true, data: {status: "connected", serverId: "srv_1", tools: 4, readOnlyTools: 2}});
  show();
  const panel = within((await screen.findByRole("heading", {name: /Needs you/})).closest("section")!);
  expect(panel.getByText("Linear stopped working")).toBeTruthy();
  expect(panel.getByText(/The server stopped answering/)).toBeTruthy();
  fireEvent.click(panel.getByRole("button", {name: "Connect again"}));
  await waitFor(() => expect(m.client.connectorAction).toHaveBeenCalledWith({action: "connect", connectorId: "linear"}));
});

it("shows when V19 last confirmed a connected service", async () => {
  m.client.listConnectors.mockResolvedValue(data(true, {state: "connected", serverId: "srv_1", toolCount: 4, lastCheck: {at: new Date(Date.now() - 3 * 3_600_000).toISOString(), outcome: "ok", detail: null}}));
  show();
  expect(await screen.findByText(/Connected · Checked 3 h ago/)).toBeTruthy();
  expect(screen.queryByRole("heading", {name: /Needs you/})).toBeNull();
});

it("an admin sets one tool to Ask or Off from the connector's details", async () => {
  m.client.listConnectors.mockResolvedValue(data(true, {state: "connected", serverId: "srv_1", toolCount: 2, readOnlyToolCount: 1, tools: [{name: "list_issues", readOnly: true, rule: "on"}, {name: "delete_issue", readOnly: false, rule: "on"}]}));
  m.client.connectorAction.mockResolvedValue({ok: true, data: {tool: "delete_issue", rule: "off"}});
  show();
  fireEvent.click(await screen.findByRole("button", {name: "Manage"}));
  const tools = screen.getByRole("list", {name: "Linear tools"});
  const del = within(tools).getByRole("radiogroup", {name: "delete_issue rule"});
  fireEvent.click(within(del).getByRole("radio", {name: "Off"}));
  expect(within(del).getByRole("radio", {name: "Off"}).getAttribute("aria-checked")).toBe("true");
  await waitFor(() => expect(m.client.connectorAction).toHaveBeenCalledWith({action: "tool_rule", serverId: "srv_1", tool: "delete_issue", rule: "off"}));
});

it("shows the Agent's recent calls through a connector", async () => {
  const activity = {calls: 1, failed: 0, approved: 0, lastAt: new Date().toISOString(), failingStreak: 0, recent: [{at: new Date().toISOString(), tool: "list_issues", ok: true, approvedByPerson: false, reason: null}]};
  m.client.listConnectors.mockResolvedValue(data(true, {state: "connected", serverId: "srv_1", toolCount: 1, readOnlyToolCount: 1, activity}));
  show();
  expect(await screen.findByText(/Connected · 1 call this week/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", {name: "Manage"}));
  expect(within(screen.getByRole("list", {name: "Linear recent calls"})).getByText("worked")).toBeTruthy();
});
