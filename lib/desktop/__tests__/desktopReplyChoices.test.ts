/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
import { desktopClient } from "../../../desktop/src/lib/desktopClient";
import { AgentChatView } from "../../../desktop/src/views/AgentChatView";
import { splitReplyChoices } from "../../../desktop/src/lib/replyChoices";

describe("splitReplyChoices", () => {
  it("strips a trailing choices block and returns its options", () => {
    const reply = "Which branch should I use?\n\n```choices\n- main\n- v19/fix-login\n```";
    expect(splitReplyChoices(reply)).toEqual({ text: "Which branch should I use?", choices: ["main", "v19/fix-login"] });
  });

  it("accepts numbered and starred lines and trailing whitespace", () => {
    const reply = "Pick one.\n```choices\n1. Ship it\n* Wait\n```\n\n";
    expect(splitReplyChoices(reply).choices).toEqual(["Ship it", "Wait"]);
  });

  it("drops repeated options", () => {
    expect(splitReplyChoices("Ok?\n```choices\n- Yes\n- yes\n- No\n```").choices).toEqual(["Yes", "No"]);
  });

  it("leaves replies without a trailing block untouched", () => {
    const reply = "```choices\n- A\n- B\n```\nMore text after.";
    expect(splitReplyChoices(reply)).toEqual({ text: reply, choices: [] });
    expect(splitReplyChoices("Plain answer.")).toEqual({ text: "Plain answer.", choices: [] });
  });

  it("ignores blocks with too few, too many or too long options", () => {
    expect(splitReplyChoices("Q\n```choices\n- Only one\n```").choices).toEqual([]);
    expect(splitReplyChoices("Q\n```choices\n- a\n- b\n- c\n- d\n- e\n```").choices).toEqual([]);
    expect(splitReplyChoices(`Q\n\`\`\`choices\n- ${"x".repeat(121)}\n- ok\n\`\`\``).choices).toEqual([]);
  });
});

describe("reply choices in the Agent chat", () => {
  const summary = { id: "choices-conversation", title: "Choices", createdAt: "2026-12-06T00:00:00Z", updatedAt: "2026-12-06T00:00:00Z", turnCount: 0 };
  const ok = (data: unknown) => Response.json({ ok: true, data });
  let bodies: Array<Record<string, unknown>> = [];
  beforeEach(() => {
    bodies = [];
    window.localStorage.clear(); Element.prototype.scrollTo = vi.fn();
    desktopClient.setApiBase("https://visionxixlabs.com"); desktopClient.setSession("synthetic-choices-session");
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/messages")) {
        bodies.push(JSON.parse(String(init?.body)));
        const reply = bodies.length === 1 ? "Which environment?\n\n```choices\n- Staging\n- Production\n```" : "Got it.";
        return ok({ reply, proposal: null, usage: { decisionSteps: 1, inputTokens: 1, outputTokens: 1, totalTokens: 2 } });
      }
      if (path === "/api/desktop/ai-providers") return ok({ providers: [{ provider: "vercel_gateway", models: [{ id: "fixture/model", label: "Fixture model", tier: "standard" }] }], policy: { enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: "fixture/model" }, fallbackOrder: ["vercel_gateway"] } });
      if (path === "/api/desktop/agent/conversations") return ok({ conversations: [summary] });
      if (path.startsWith("/api/desktop/agent/conversations/")) return ok({ ...summary, turns: [], actions: [] });
      if (path === "/api/desktop/agent/skills") return ok({ skills: [] });
      if (path === "/api/desktop/agent/routines") return ok({ routines: [] });
      if (path === "/api/desktop/agent/memory") return ok({ memories: [] });
      if (path === "/api/desktop/github/repositories") return ok({ repositories: [], totalCount: 0, truncated: false });
      if (path === "/api/desktop/environments") return ok({ environments: [] });
      return Response.json({ ok: false, error: "not_in_fixture" }, { status: 404 });
    }));
  });
  afterEach(() => { cleanup(); desktopClient.setSession(undefined); vi.unstubAllGlobals(); });

  it("shows the options as buttons and sends the one picked", async () => {
    render(createElement(AgentChatView));
    await screen.findByRole("option", { name: "Fixture model" });
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Agent conversation" }) as HTMLSelectElement).value).toBe(summary.id));
    const box = screen.getByRole("textbox", { name: /request/i }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Deploy the site" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const group = await screen.findByRole("group", { name: "Suggested replies" });
    expect(screen.queryByText(/```choices/)).toBeNull();
    expect(screen.getByText("Which environment?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Staging" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toMatchObject({ message: "Staging" });
    await waitFor(() => expect(group.isConnected).toBe(false));
  });
});
