/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AgentConnectorsPanel } from "../AgentConnectorsPanel";

const linear = { id: "linear", name: "Linear", publisher: "Linear", category: "Project management", status: "official", auth: "oauth", summary: "Issues and projects", connection: { kind: "remote", url: "https://mcp.linear.app/mcp" }, state: "connected", mode: "reads", serverId: "s1", toolCount: 12, readOnlyToolCount: 7, request: null };
const jira = { ...linear, id: "jira", name: "Jira", publisher: "Atlassian", summary: "Tickets", state: "not_connected", serverId: null, toolCount: 0, readOnlyToolCount: 0 };
let fetchMock: ReturnType<typeof vi.fn>;
const board = (canManage: boolean) => ({ ok: true, data: { connectors: [jira, linear], custom: [], canManage } });
const reply = (body: unknown) => Promise.resolve({ json: () => Promise.resolve(body) });

beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("lists connectors with connected ones first, and lets an admin change the Agent rule", async () => {
  fetchMock.mockImplementation((_url: string, init?: RequestInit) => reply(init?.method === "POST" ? { ok: true, data: {} } : board(true)));
  render(createElement(AgentConnectorsPanel));
  const rule = await screen.findByRole("combobox", { name: "What the Agent may do with Linear" });
  const names = screen.getAllByRole("row").slice(1).map((row) => row.textContent ?? "");
  expect(names[0]).toContain("Linear");
  fireEvent.change(rule, { target: { value: "ask" } });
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
