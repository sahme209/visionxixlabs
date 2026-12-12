/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AgentConnectorsPanel } from "../AgentConnectorsPanel";

const linear = { id: "linear", name: "Linear", publisher: "Linear", category: "Project management", status: "official", auth: "oauth", summary: "Issues and projects", connection: { kind: "remote", url: "https://mcp.linear.app/mcp" }, state: "connected", mode: "reads", serverId: "s1", toolCount: 12, readOnlyToolCount: 7, request: null };
const jira = { ...linear, id: "jira", name: "Jira", publisher: "Atlassian", summary: "Tickets", state: "not_connected", serverId: null, toolCount: 0, readOnlyToolCount: 0 };
let fetchMock: ReturnType<typeof vi.fn>;
const board = (canManage: boolean) => ({ ok: true, data: { connectors: [jira, linear], custom: [], canManage } });
const reply = (body: unknown) => Promise.resolve({ json: () => Promise.resolve(body) });

beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows connectors in use apart from the rest, and lets an admin change the Agent rule at once", async () => {
  fetchMock.mockImplementation((_url: string, init?: RequestInit) => init?.method === "POST" ? new Promise(() => {}) : reply(board(true)));
  render(createElement(AgentConnectorsPanel));
  const rule = await screen.findByRole("combobox", { name: "What the Agent may do with Linear" });
  expect(within(screen.getByRole("list", { name: "Connectors in use" })).getByText("Linear")).toBeTruthy();
  expect(within(screen.getByRole("list", { name: "Connectors to add" })).getByText("Jira")).toBeTruthy();
  fireEvent.change(rule, { target: { value: "ask" } });
  expect((rule as HTMLSelectElement).value).toBe("ask");
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/control/connectors", expect.objectContaining({ method: "POST" })));
  const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
  expect(JSON.parse(post[1].body)).toMatchObject({ action: "set_mode", mode: "ask" });
});

it("shows members the rule as text and lets them ask an admin", async () => {
  fetchMock.mockImplementation(() => reply(board(false)));
  render(createElement(AgentConnectorsPanel));
  await screen.findByText("Jira");
  expect(screen.queryByRole("combobox", { name: /What the Agent may do/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show Jira details" }));
  expect(screen.getByRole("button", { name: "Ask an admin" })).toBeTruthy();
});

it("explains a failed read inside the list with Try again", async () => {
  fetchMock.mockImplementationOnce(() => reply({ ok: false, error: "connectors_unavailable" })).mockImplementation(() => reply(board(true)));
  render(createElement(AgentConnectorsPanel));
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("combobox", { name: "What the Agent may do with Linear" })).toBeTruthy();
});

it("puts a broken connection at the top with one button that reconnects it", async () => {
  const broken = { ...linear, state: "needs_reconnect", lastCheck: { at: "2026-12-07T09:00:00Z", outcome: "needs_credentials", detail: null } };
  fetchMock.mockImplementation((_url: string, init?: RequestInit) => reply(init?.method === "POST" ? { ok: true, data: { status: "connected", tools: 12, readOnlyTools: 7 } } : { ok: true, data: { connectors: [jira, broken], custom: [], canManage: true } }));
  render(createElement(AgentConnectorsPanel));
  const panel = (await screen.findByRole("heading", { name: /Needs you/ })).closest("section")!;
  expect(within(panel).getByText("Linear stopped working")).toBeTruthy();
  expect(within(panel).getByText(/Its sign-in expired/)).toBeTruthy();
  fireEvent.click(within(panel).getByRole("button", { name: "Connect again" }));
  await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST" && JSON.parse(init.body).action === "connect" && JSON.parse(init.body).connectorId === "linear")).toBe(true));
});

it("says when V19 last confirmed a connection and that nothing needs the person", async () => {
  const fresh = { ...linear, lastCheck: { at: new Date(Date.now() - 5 * 60_000).toISOString(), outcome: "ok", detail: null } };
  fetchMock.mockImplementation(() => reply({ ok: true, data: { connectors: [jira, fresh], custom: [], canManage: true } }));
  render(createElement(AgentConnectorsPanel));
  expect(await screen.findByText(/Checked 5 min ago/)).toBeTruthy();
  expect(screen.getByText(/Nothing needs you/)).toBeTruthy();
});

it("lists a connected server's tools and lets an admin switch one off at once", async () => {
  const withTools = { ...linear, tools: [{ name: "list_issues", readOnly: true, rule: "on" }, { name: "delete_issue", readOnly: false, rule: "ask" }] };
  fetchMock.mockImplementation((_url: string, init?: RequestInit) => init?.method === "POST" ? new Promise(() => {}) : reply({ ok: true, data: { connectors: [jira, withTools], custom: [], canManage: true } }));
  render(createElement(AgentConnectorsPanel));
  expect(await screen.findByText(/1 ask/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show Linear details" }));
  const tools = screen.getByRole("list", { name: "Linear tools" });
  const del = within(tools).getByRole("radiogroup", { name: "delete_issue rule" });
  expect(within(del).getByRole("radio", { name: "Ask" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(within(del).getByRole("radio", { name: "Off" }));
  expect(within(del).getByRole("radio", { name: "Off" }).getAttribute("aria-checked")).toBe("true");
  await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
  const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
  expect(JSON.parse(post[1].body)).toEqual({ action: "tool_rule", serverId: "s1", tool: "delete_issue", rule: "off" });
});

it("shows members each tool's rule as text", async () => {
  const withTools = { ...linear, tools: [{ name: "list_issues", readOnly: true, rule: "off" }] };
  fetchMock.mockImplementation(() => reply({ ok: true, data: { connectors: [jira, withTools], custom: [], canManage: false } }));
  render(createElement(AgentConnectorsPanel));
  fireEvent.click(await screen.findByRole("button", { name: "Show Linear details" }));
  const tools = screen.getByRole("list", { name: "Linear tools" });
  expect(within(tools).queryByRole("radiogroup")).toBeNull();
  expect(within(tools).getByText("Off")).toBeTruthy();
});

it("shows what the Agent did through a connector this week, with failures in plain words", async () => {
  const activity = { calls: 2, failed: 1, approved: 1, lastAt: new Date().toISOString(), failingStreak: 1, recent: [
    { at: new Date(Date.now() - 2 * 60_000).toISOString(), tool: "create_issue", ok: false, approvedByPerson: true, reason: "The sign-in expired." },
    { at: new Date(Date.now() - 60 * 60_000).toISOString(), tool: "list_issues", ok: true, approvedByPerson: false, reason: null },
  ] };
  fetchMock.mockImplementation(() => reply({ ok: true, data: { connectors: [jira, { ...linear, activity }], custom: [], canManage: true } }));
  render(createElement(AgentConnectorsPanel));
  expect(await screen.findByText(/2 calls this week · 1 failed/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show Linear details" }));
  const calls = screen.getByRole("list", { name: "Linear recent calls" });
  expect(within(calls).getByText(/The sign-in expired\. · approved by a person/)).toBeTruthy();
  expect(within(calls).getByText("2 min ago")).toBeTruthy();
});
