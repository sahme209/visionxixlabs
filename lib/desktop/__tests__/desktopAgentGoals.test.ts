/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
const shellOpen = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-shell", () => ({ open: shellOpen }));
import { desktopClient } from "../../../desktop/src/lib/desktopClient";
import { AgentGoalNudge, AgentGoalsSection, goalToSurface, goalsNeedingYouFirst } from "../../../desktop/src/components/AgentGoals";

const goal = (over: Record<string, unknown> = {}) => ({
  id: "g1", title: "Fix the tests", goal: "Keep going until the tests pass", repositoryFullName: "acme/app", status: "waiting_person", legs: 3,
  plan: [{ text: "Run the tests", status: "completed" }, { text: "Fix the failing test", status: "in_progress" }, { text: "Open a pull request", status: "pending" }],
  lastSummary: "Which database should I use?", startedAt: "2026-12-07T12:00:00.000Z", deadlineAt: "2099-01-01T00:00:00.000Z", finishedAt: null,
  conversationId: "c1", createdByUserId: "u1", mine: true, ...over,
});
const ok = (data: unknown) => Response.json({ ok: true, data });

describe("Goals in the Agent's Details panel", () => {
  let list: { enabled: boolean; goals: unknown[] };
  let patches: Array<{ path: string; body: unknown }>;
  beforeEach(() => {
    list = { enabled: true, goals: [goal()] };
    patches = [];
    desktopClient.setApiBase("https://visionxixlabs.com"); desktopClient.setSession("synthetic-goals-session");
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === "/api/desktop/agent/goals") return ok(list);
      if (path.startsWith("/api/desktop/agent/goals/") && init?.method === "PATCH") { patches.push({ path, body: JSON.parse(String(init.body)) }); return ok({ kind: "agent_goal" }); }
      return Response.json({ ok: false, error: "not_in_fixture" }, { status: 404 });
    }));
  });
  afterEach(() => { cleanup(); desktopClient.setSession(undefined); vi.unstubAllGlobals(); vi.restoreAllMocks(); shellOpen.mockReset(); });

  describe("when a goal waits for AI credit", () => {
    const pack = { sku: "ai_credits_10", priceCents: 1000, creditCents: 1000, bonusCents: 0 };
    const usage = (addOnCents: number, canManageBilling = true) => ({ ok: true as const, data: { periodMonth: "2026-12", aiInvocationCount: 3, aiInputTokens: 1, aiOutputTokens: 1, aiCostCents: 0,
      billingSnapshot: { version: 1, plan: { available: false }, canManageBilling, allowance: { available: true, baseCents: 0, addOnCents, poolCents: addOnCents, usedCents: 0, heldCents: 0, includedRemainingCents: addOnCents, overagePolicy: "block" } },
      statement: { ai: null, savingsCents: 0, paidServices: null, credit: { open: true, packs: [pack] } } } }) as never;
    const waitingForCredit = () => goal({ lastSummary: `Your V19 Agent has paused "Fix the tests". The workspace doesn't have enough AI credit for the next step.`, waitingFor: "workspace_ai_credit_pool_exhausted" });

    it("offers credit in place, pays on Stripe, then keeps going from the same goal", async () => {
      list.goals = [waitingForCredit()];
      const summary = vi.spyOn(desktopClient, "usageSummary").mockResolvedValueOnce(usage(0)).mockResolvedValue(usage(1000));
      const checkout = vi.spyOn(desktopClient, "creditCheckout").mockResolvedValue({ ok: true, data: { url: "https://checkout.stripe.com/c/pay/fixture" } } as never);
      shellOpen.mockResolvedValue(undefined);
      render(createElement(AgentGoalsSection, { revision: 0, onOpenConversation: vi.fn() }));
      const card = await screen.findByTestId("agent-credit-stop");
      expect(card.textContent).toContain("nothing was charged");
      expect(screen.queryByLabelText("Your answer for Fix the tests")).toBeNull();
      expect(within(card).queryByRole("button", { name: "Edit the request" })).toBeNull();
      fireEvent.click(await within(card).findByRole("button", { name: "Add $10 of credit" }));
      await waitFor(() => expect(shellOpen).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/fixture"));
      expect(checkout.mock.calls[0][1]).toMatch(/^desktop-agent-goal-/);
      fireEvent.click(await within(card).findByRole("button", { name: "I've paid, check now" }));
      expect(await within(card).findByText(/ready to keep going from its to-do list/)).toBeTruthy();
      fireEvent.click(within(card).getByRole("button", { name: "Keep going" }));
      await waitFor(() => expect(patches).toEqual([{ path: "/api/desktop/agent/goals/g1", body: { action: "resume" } }]));
      expect(summary).toHaveBeenCalled();
    });

    it("offers credit in the line above the composer in the goal's own chat, not an answer box", async () => {
      list.goals = [waitingForCredit()];
      vi.spyOn(desktopClient, "usageSummary").mockResolvedValueOnce(usage(0)).mockResolvedValue(usage(1000));
      vi.spyOn(desktopClient, "creditCheckout").mockResolvedValue({ ok: true, data: { url: "https://checkout.stripe.com/c/pay/fixture" } } as never);
      shellOpen.mockResolvedValue(undefined);
      render(createElement(AgentGoalNudge, { conversationId: "c1", revision: 0, onOpenConversation: vi.fn() }));
      const card = await screen.findByTestId("agent-credit-stop");
      expect(screen.queryByLabelText("Your answer for Fix the tests")).toBeNull();
      fireEvent.click(await within(card).findByRole("button", { name: "Add $10 of credit" }));
      fireEvent.click(await within(card).findByRole("button", { name: "I've paid, check now" }));
      fireEvent.click(await within(card).findByRole("button", { name: "Keep going" }));
      await waitFor(() => expect(patches).toEqual([{ path: "/api/desktop/agent/goals/g1", body: { action: "resume" } }]));
    });

    it("says Open, not Answer, for a goal waiting for credit in another chat", async () => {
      list.goals = [waitingForCredit()];
      render(createElement(AgentGoalNudge, { conversationId: "other", revision: 0, onOpenConversation: vi.fn() }));
      expect((await screen.findByRole("button", { name: "Open the chat of Fix the tests" })).textContent).toBe("Open");
      expect(screen.queryByTestId("agent-credit-stop")).toBeNull();
    });

    it("tells a member who can add credit, and shows no offer on someone else's goal", async () => {
      list.goals = [waitingForCredit(), goal({ id: "g2", title: "Their goal", mine: false, waitingFor: "workspace_ai_credit_pool_exhausted" })];
      vi.spyOn(desktopClient, "usageSummary").mockResolvedValue(usage(0, false));
      const checkout = vi.spyOn(desktopClient, "creditCheckout");
      render(createElement(AgentGoalsSection, { revision: 0, onOpenConversation: vi.fn() }));
      const cards = await screen.findAllByTestId("agent-credit-stop");
      expect(cards).toHaveLength(1);
      await within(cards[0]).findByText(/owner or admin can add credit.*The goal and its to-do list are kept here; press Keep going once they have/);
      expect(within(cards[0]).queryByRole("button", { name: /of credit$/ })).toBeNull();
      expect(checkout).not.toHaveBeenCalled();
    });
  });

  it("shows a waiting goal with its steps, the Agent's question and a way to answer", async () => {
    const open = vi.fn();
    render(createElement(AgentGoalsSection, { revision: 0, onOpenConversation: open }));
    expect(await screen.findByText("Fix the tests")).toBeTruthy();
    expect(screen.getByText(/Needs you · 3 legs · acme\/app/)).toBeTruthy();
    expect(screen.getByRole("img", { name: "1 of 3 steps done" })).toBeTruthy();
    expect(screen.getByText("Which database should I use?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open the chat of Fix the tests" }));
    expect(open).toHaveBeenCalledWith("c1");
    fireEvent.change(screen.getByLabelText("Your answer for Fix the tests"), { target: { value: "Use Postgres" } });
    fireEvent.click(screen.getByRole("button", { name: "Keep going" }));
    await waitFor(() => expect(patches).toEqual([{ path: "/api/desktop/agent/goals/g1", body: { action: "resume", note: "Use Postgres" } }]));
  });

  it("stops a running goal and offers no answer box while it works", async () => {
    list.goals = [goal({ status: "active", lastSummary: null })];
    render(createElement(AgentGoalsSection, { revision: 0, onOpenConversation: vi.fn() }));
    expect(await screen.findByText(/Working · 3 legs · about/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Keep going" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop Fix the tests" }));
    await waitFor(() => expect(patches).toEqual([{ path: "/api/desktop/agent/goals/g1", body: { action: "stop" } }]));
  });

  it("never offers to resume someone else's goal or a finished one, and calls done the Agent's word", async () => {
    list.goals = [goal({ id: "g2", title: "Their goal", mine: false }), goal({ id: "g3", title: "Old goal", status: "done" })];
    render(createElement(AgentGoalsSection, { revision: 0, onOpenConversation: vi.fn() }));
    expect(await screen.findByText("Their goal")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Keep going" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stop Their goal" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop Old goal" })).toBeNull();
    expect(screen.getByText(/Says it is done/)).toBeTruthy();
    expect(screen.queryByText(/verified/i)).toBeNull();
  });

  it("says who turns goals on when the workspace has them off", async () => {
    list = { enabled: false, goals: [] };
    render(createElement(AgentGoalsSection, { revision: 0, onOpenConversation: vi.fn() }));
    expect(await screen.findByText(/switched off for this workspace/)).toBeTruthy();
    expect(screen.queryByText("No goals yet.")).toBeNull();
  });

  it("explains a server that has no goals yet", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    render(createElement(AgentGoalsSection, { revision: 0, onOpenConversation: vi.fn() }));
    expect(await screen.findByText(/are not on your V19 server yet/)).toBeTruthy();
  });
  it("shows what a goal has used so far, and nothing before its first model call", async () => {
    list.goals = [goal({ usage: { modelCalls: 14, inputTokens: 180000, outputTokens: 2400, model: "anthropic/claude-haiku-4.5" } }), goal({ id: "g2", title: "Second goal", usage: { modelCalls: 0, inputTokens: 0, outputTokens: 0, model: null } })];
    render(createElement(AgentGoalsSection, { revision: 0, onOpenConversation: vi.fn() }));
    expect(await screen.findByText("14 model calls · 182k tokens · on claude-haiku-4.5")).toBeTruthy();
    expect(screen.queryByText(/0 model calls/)).toBeNull();
  });

  it("lists goals that need the person first, then the ones at work", async () => {
    list.goals = [goal({ id: "a", title: "Old one", status: "done" }), goal({ id: "b", title: "At work", status: "active" }), goal({ id: "c", title: "Asks", status: "waiting_person" })];
    expect(goalsNeedingYouFirst(list.goals as never).map(item => item.id)).toEqual(["c", "b", "a"]);
    render(createElement(AgentGoalsSection, { revision: 0, onOpenConversation: vi.fn() }));
    await screen.findByText("Asks");
    expect(screen.getAllByRole("listitem").filter(item => item.querySelector("[title]")).map(item => item.querySelector("p")?.textContent)).toEqual(["Asks", "At work", "Old one"]);
  });

  it("picks only the person's own open goal for the line above the composer", () => {
    expect(goalToSurface([goal({ status: "waiting_person", mine: false }), goal({ id: "g2", status: "active" })] as never)?.id).toBe("g2");
    expect(goalToSurface([goal({ id: "g2", status: "active" }), goal({ id: "g3", status: "waiting_person" })] as never)?.id).toBe("g3");
    expect(goalToSurface([goal({ status: "done" }), goal({ status: "waiting_person", mine: false })] as never)).toBeNull();
  });

  it("shows a waiting goal above the composer with a way to its chat", async () => {
    const open = vi.fn();
    render(createElement(AgentGoalNudge, { conversationId: "other", revision: 0, onOpenConversation: open }));
    const line = await screen.findByRole("region", { name: "A goal needs you" });
    expect(line.textContent).toContain("Needs you");
    expect(line.textContent).toContain("Which database should I use?");
    expect(screen.queryByLabelText("Your answer for Fix the tests")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open the chat of Fix the tests" }));
    expect(open).toHaveBeenCalledWith("c1");
  });

  it("takes the answer right above the composer in the goal's own chat", async () => {
    render(createElement(AgentGoalNudge, { conversationId: "c1", revision: 0, onOpenConversation: vi.fn() }));
    fireEvent.change(await screen.findByLabelText("Your answer for Fix the tests"), { target: { value: "Postgres" } });
    expect(screen.queryByRole("button", { name: "Open the chat of Fix the tests" })).toBeNull();
    list.goals = [goal({ status: "active" })];
    fireEvent.click(screen.getByRole("button", { name: "Keep going" }));
    await waitFor(() => expect(patches).toEqual([{ path: "/api/desktop/agent/goals/g1", body: { action: "resume", note: "Postgres" } }]));
    // Back at work in its own chat: the chat shows it, so the line goes away.
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  });

  it("says a working goal in one line elsewhere, and nothing when there is none or goals are off for the answer", async () => {
    list.goals = [goal({ status: "active" })];
    const view = render(createElement(AgentGoalNudge, { conversationId: null, revision: 0, onOpenConversation: vi.fn() }));
    const line = await screen.findByRole("region", { name: "A goal is working in the background" });
    expect(line.textContent).toContain("1 of 3 steps");
    view.unmount();
    list = { enabled: false, goals: [goal()] };
    render(createElement(AgentGoalNudge, { conversationId: "c1", revision: 0, onOpenConversation: vi.fn() }));
    expect(await screen.findByText(/Background goals are switched off/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Keep going" })).toBeNull();
    cleanup();
    list = { enabled: true, goals: [goal({ status: "done" })] };
    const none = render(createElement(AgentGoalNudge, { conversationId: null, revision: 0, onOpenConversation: vi.fn() }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(none.container.textContent).toBe("");
  });
});
