/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
import { desktopClient } from "../../../desktop/src/lib/desktopClient";
import { AgentChatView } from "../../../desktop/src/views/AgentChatView";
import { MODE_COMMANDS, SLASH_COMMANDS, matchModel, parsePlainCommand, parseSlashCommand, slashSuggestions } from "../../../desktop/src/lib/slashCommands";

const models = [
  { key: "vercel_gateway:anthropic/claude-opus-5-5", label: "Claude Opus 5.5" },
  { key: "vercel_gateway:openai/gpt-6", label: "GPT-6" },
  { key: "vercel_gateway:x/off", label: "Turned off model", unavailable: true },
];

describe("slash command parsing", () => {
  it("reads a leading command and the text after it", () => {
    expect(parseSlashCommand("/plan add a dark theme")).toMatchObject({ command: { name: "plan" }, text: "add a dark theme" });
    expect(parseSlashCommand("/PLAN\nfirst line\nsecond")).toMatchObject({ command: { name: "plan" }, text: "first line\nsecond" });
    expect(parseSlashCommand("/new")).toMatchObject({ command: { name: "new" }, text: "" });
    expect(parseSlashCommand("/clear")).toMatchObject({ command: { name: "new" } });
    expect(parseSlashCommand("/ask why")).toMatchObject({ command: { name: "inspect" }, text: "why" });
  });

  it("leaves ordinary text, paths and unknown words alone", () => {
    expect(parseSlashCommand("/usr/bin/env is missing")).toBeNull();
    expect(parseSlashCommand("/deploy now")).toBeNull();
    expect(parseSlashCommand("please /plan this")).toBeNull();
    expect(parseSlashCommand("")).toBeNull();
  });

  it("lists matching commands while the word is typed, then stops", () => {
    expect(slashSuggestions("/").map(s => s.label)).toEqual(SLASH_COMMANDS.map(c => `/${c.name}`));
    expect(slashSuggestions("/pl")).toEqual([expect.objectContaining({ label: "/plan", insert: "/plan ", runsNow: false })]);
    expect(slashSuggestions("/ne")).toEqual([expect.objectContaining({ label: "/new", insert: "/new", runsNow: true })]);
    expect(slashSuggestions("/cl")[0].label).toBe("/new");
    expect(slashSuggestions("/plan fix it")).toEqual([]);
    expect(slashSuggestions("hello")).toEqual([]);
    expect(slashSuggestions("/zzz")).toEqual([]);
  });

  it("lists available models after /model and matches loosely", () => {
    expect(slashSuggestions("/model ", models).map(s => s.label)).toEqual(["Claude Opus 5.5", "GPT-6"]);
    expect(slashSuggestions("/model opus", models).map(s => s.label)).toEqual(["Claude Opus 5.5"]);
    expect(matchModel(models, "opus 5.5")?.label).toBe("Claude Opus 5.5");
    expect(matchModel(models, "gpt-6")?.label).toBe("GPT-6");
    expect(matchModel(models, "turned off")).toBeUndefined();
    expect(matchModel(models, "")).toBeUndefined();
  });

  it("covers every Agent mode with a command", () => {
    expect([...MODE_COMMANDS].sort()).toEqual(["build", "deepops", "engineer", "inspect", "plan"]);
  });
});

describe("plain English app actions", () => {
  const plain = (text: string) => { const parsed = parsePlainCommand(text, models); return parsed ? [parsed.command.name, parsed.text] : null; };
  it("understands everyday wording for each action", () => {
    expect(plain("Start a new chat")).toEqual(["new", ""]);
    expect(plain("new conversation please")).toEqual(["new", ""]);
    expect(plain("Export this chat")).toEqual(["export", ""]);
    expect(plain("copy the conversation to the clipboard")).toEqual(["export", ""]);
    expect(plain("show my routines")).toEqual(["routines", ""]);
    expect(plain("show my goals")).toEqual(["goals", ""]);
    expect(plain("open the background work")).toEqual(["goals", ""]);
    expect(plain("Can you show me my chat history?")).toEqual(["history", ""]);
    expect(plain("open my memory")).toEqual(["memory", ""]);
    expect(plain("hide the details panel")).toEqual(["details", "close"]);
    expect(plain("show details")).toEqual(["details", "open"]);
    expect(plain("switch to opus")).toEqual(["model", "opus"]);
    expect(plain("use the GPT-6 model")).toEqual(["model", "gpt-6"]);
  });
  it("switches mode and keeps the request that follows", () => {
    expect(plain("Switch to plan mode")).toEqual(["plan", ""]);
    expect(plain("plan mode")).toEqual(["plan", ""]);
    expect(plain("switch to plan mode and add a status page")).toEqual(["plan", "add a status page"]);
    expect(plain("go back to build mode")).toEqual(["build", ""]);
    expect(plain("use read-only mode: why did the deploy fail")).toEqual(["inspect", "why did the deploy fail"]);
  });
  it("leaves real requests for the Agent", () => {
    for (const text of ["build a status page", "plan the migration to Postgres 17", "use pnpm for installs", "switch to the staging branch", "export the users table to CSV", "start a new chat about billing and summarise invoices from last week for me", "what do you remember about me?", "show me the failing tests"]) expect(plain(text)).toBeNull();
  });
});

describe("slash commands in the Agent composer", () => {
  const summary = { id: "slash-conversation", title: "Slash", createdAt: "2026-12-06T00:00:00Z", updatedAt: "2026-12-06T00:00:00Z", turnCount: 0 };
  const ok = (data: unknown) => Response.json({ ok: true, data });
  let bodies: Array<Record<string, unknown>> = [];
  let created = 0;
  beforeEach(() => {
    bodies = []; created = 0;
    window.localStorage.clear(); Element.prototype.scrollTo = vi.fn();
    desktopClient.setApiBase("https://visionxixlabs.com"); desktopClient.setSession("synthetic-slash-session");
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/messages")) { bodies.push(JSON.parse(String(init?.body))); return ok({ reply: "Planned", proposal: null, usage: { decisionSteps: 1, inputTokens: 1, outputTokens: 1, totalTokens: 2 } }); }
      if (path === "/api/desktop/ai-providers") return ok({ providers: [{ provider: "vercel_gateway", models: [{ id: "fixture/model", label: "Fixture model", tier: "standard" }] }], policy: { enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: "fixture/model" }, fallbackOrder: ["vercel_gateway"] } });
      if (path === "/api/desktop/agent/conversations" && init?.method === "POST") { created += 1; return ok({ ...summary, id: `new-${created}` }); }
      if (path === "/api/desktop/agent/conversations") return ok({ conversations: [summary] });
      if (path.startsWith("/api/desktop/agent/conversations/")) return ok({ ...summary, id: path.split("/").pop(), turns: [], actions: [] });
      if (path === "/api/desktop/agent/skills") return ok({ skills: [] });
      if (path === "/api/desktop/agent/routines") return ok({ routines: [] });
      if (path === "/api/desktop/github/repositories") return ok({ repositories: [], totalCount: 0, truncated: false });
      if (path === "/api/desktop/environments") return ok({ environments: [] });
      return Response.json({ ok: false, error: "not_in_fixture" }, { status: 404 });
    }));
  });
  afterEach(() => { cleanup(); desktopClient.setSession(undefined); vi.unstubAllGlobals(); });

  async function ready() {
    render(createElement(AgentChatView));
    await screen.findByRole("option", { name: "Fixture model" });
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Agent conversation" }) as HTMLSelectElement).value).toBe(summary.id));
    return screen.getByRole("textbox", { name: /request/i }) as HTMLTextAreaElement;
  }

  it("shows the command menu for / and picks with the keyboard", async () => {
    const box = await ready();
    fireEvent.change(box, { target: { value: "/pl" } });
    const menu = screen.getByRole("listbox", { name: "Commands" });
    expect(menu.textContent).toContain("/plan");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("/plan ");
    expect(bodies).toHaveLength(0);
    fireEvent.keyDown(box, { key: "Escape" });
  });

  it("/plan <request> switches to Plan and sends the request in that mode", async () => {
    const box = await ready();
    fireEvent.change(box, { target: { value: "/plan add a status page" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ message: "add a status page", workspaceContext: { operationMode: "plan" } });
  });

  it("/model switches the model without sending anything", async () => {
    const box = await ready();
    fireEvent.change(box, { target: { value: "/model fix" } });
    expect(screen.getByRole("listbox", { name: "Commands" }).textContent).toContain("Fixture model");
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(box.value).toBe(""));
    expect(bodies).toHaveLength(0);
    expect(screen.queryByText(/No available model matches/)).toBeNull();
    expect(screen.queryByRole("listbox", { name: "Commands" })).toBeNull();
  });

  it("an unknown model name keeps the text and says why", async () => {
    const box = await ready();
    fireEvent.change(box, { target: { value: "/model nonsense" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText(/No available model matches “nonsense”/);
    expect(box.value).toBe("/model nonsense");
    expect(bodies).toHaveLength(0);
  });

  it("/export copies the chat as Markdown without sending anything", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const box = await ready();
    fireEvent.change(box, { target: { value: "check the logs" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText("Planned");
    fireEvent.change(box, { target: { value: "/export" } });
    fireEvent.keyDown(box, { key: "Escape" });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText(/Copied this chat as Markdown \(2 messages\)/);
    expect(writeText).toHaveBeenCalledWith("# Slash\n\n## You\n\ncheck the logs\n\n## V19\n\nPlanned\n");
    expect(bodies).toHaveLength(1);
    expect(box.value).toBe("");
  });

  it("plain English does the same as the slash, and real requests are still sent", async () => {
    const box = await ready();
    fireEvent.change(box, { target: { value: "switch to plan mode and add a status page" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ message: "add a status page", workspaceContext: { operationMode: "plan" } });
    fireEvent.change(box, { target: { value: "go back to build mode" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText("Switched to Build mode. Tell the Agent what you’d like.");
    expect(bodies).toHaveLength(1);
    fireEvent.change(box, { target: { value: "build a status page" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toMatchObject({ message: "build a status page", workspaceContext: { operationMode: "build" } });
  });

  it("text that is not a command is sent as written", async () => {
    const box = await ready();
    fireEvent.change(box, { target: { value: "/usr/local is full" } });
    fireEvent.keyDown(box, { key: "Escape" });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ message: "/usr/local is full", workspaceContext: { operationMode: "build" } });
  });
});
