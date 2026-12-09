/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
const m = vi.hoisted(() => ({ invoke: vi.fn(), preferences: vi.fn(), prepare: vi.fn(), client: { subscribeContext: () => () => {}, getContextRevision: () => 0, config: {} as { sessionToken?: string }, hasAuth: vi.fn(), verifyCurrentCredential: vi.fn(), listWorkspaceMembers: vi.fn(), listAgentConversations: vi.fn(), getAgentConversation: vi.fn(), aiProviderStatus: vi.fn(), listAgentSkills: vi.fn(), listGithubRepositories: vi.fn(), listGithubBranches: vi.fn(), listGithubFiles: vi.fn(), listEnvironments: vi.fn(), sendAgentMessage: vi.fn(), createAgentConversation: vi.fn(), forkAgentConversation: vi.fn(), approveAgentAction: vi.fn(), rejectAgentAction: vi.fn(), deploymentRequests: vi.fn(), listDeploymentExecutions: vi.fn(), airflowConnection: vi.fn(), listAirflowAutomations: vi.fn() } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: m.invoke }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: m.client }));
vi.mock("../../../desktop/src/lib/useNativeMenuActions", () => ({ useNativeMenuActions: vi.fn(), useUpdateMenuCheck: () => {} }));
vi.mock("../../../desktop/src/lib/preferences", () => ({ readDesktopPreferences: m.preferences, writeDesktopPreferences: vi.fn() }));
// jsdom has no canvas; the real scaling is covered by the helper tests.
vi.mock("../../../desktop/src/lib/agentImageAttachments", async original => ({ ...(await original<object>()), prepareComposerImage: m.prepare }));
import { AgentChatView } from "../../../desktop/src/views/AgentChatView";

const ready = { ok: true, data: { providers: [{ provider: "vercel_gateway", models: [{ id: "fixture/model", label: "Fixture model", tier: "standard" }] }], policy: { enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: "fixture/model" }, fallbackOrder: ["vercel_gateway"] } } };
const summary = { id: "conversation-1", title: "Saved chat", createdAt: "2026-10-16T00:00:00Z", updatedAt: "2026-10-16T00:00:00Z", turnCount: 0 };

beforeEach(() => {
  vi.resetAllMocks(); m.invoke.mockRejectedValue(new Error("native_fixture_unavailable")); m.preferences.mockResolvedValue(null); window.localStorage.clear(); Element.prototype.scrollTo = vi.fn(); m.client.config = {};
  m.client.listWorkspaceMembers.mockResolvedValue({ ok: false, error: "fixture_members_unavailable" });
  m.client.listAgentConversations.mockResolvedValue({ ok: true, data: { conversations: [summary] } });
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [] } });
  m.client.aiProviderStatus.mockResolvedValue(ready);
  m.client.listAgentSkills.mockResolvedValue({ ok: true, data: { skills: [] } });
  m.client.listGithubRepositories.mockResolvedValue({ ok: true, data: { repositories: [] } });
  m.client.listGithubBranches.mockResolvedValue({ ok: true, data: { branches: [] } });
  m.client.listGithubFiles.mockResolvedValue({ ok: true, data: { files: [], truncated: false } });
  m.client.listEnvironments.mockResolvedValue({ ok: true, data: { environments: [] } });
  m.client.sendAgentMessage.mockResolvedValue({ ok: true, data: { reply: "It shows a login page.", proposal: null, usage: null } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// Desktop round on the Mac (Dec 8): Home's plan hand-off landed in the last open chat behind a stale
// "/airflow-diagnostics" draft about another repository, so the person sent the wrong request.
const handoff = (send: boolean) => ({ text: "Goal (ship a change): fix the login page\n\nRepository: \"acme/web\"\nEnvironment: \"development\"", context: m.client.config, revision: 0, identityKey: undefined as unknown as string, send });
const busy = { ...summary, turnCount: 2, turns: [{ id: "t1", role: "user", content: "/airflow-diagnostics" }, { id: "t2", role: "assistant", content: "Airflow looks fine." }], actions: [] };

it("starts a fresh chat for a hand-off when the open chat already has messages, and sends the hand-off there", async () => {
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: busy });
  m.client.createAgentConversation.mockResolvedValue({ ok: true, data: { id: "conversation-2", title: "New chat", createdAt: "2026-12-08T00:00:00Z" } });
  m.client.sendAgentMessage.mockResolvedValue({ ok: true, data: { reply: "On it.", proposal: null, usage: null } });
  const loaded = vi.fn();
  render(createElement(AgentChatView, { requestedDraft: handoff(true), onDraftLoaded: loaded }));
  await waitFor(() => expect(m.client.createAgentConversation).toHaveBeenCalledOnce());
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalledOnce());
  expect(m.client.sendAgentMessage.mock.calls[0][0]).toBe("conversation-2");
  expect(m.client.sendAgentMessage.mock.calls[0][1]).toContain('Repository: "acme/web"');
  expect(loaded).toHaveBeenCalled();
});

it("keeps an ordinary draft (not sent at once) in the open chat", async () => {
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: busy });
  render(createElement(AgentChatView, { requestedDraft: handoff(false) }));
  await waitFor(() => expect((screen.getByRole("textbox", { name: "Agent request" }) as HTMLTextAreaElement).value).toContain("fix the login page"));
  expect(m.client.createAgentConversation).not.toHaveBeenCalled();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

// Mac re-test on 0.1.43: the hand-off named acme/web but the repository chip still showed the first repository.
it("selects the hand-off's repository so the chip matches the request", async () => {
  const repo = (fullName: string) => ({ id: fullName.length, fullName, name: fullName.split("/")[1], owner: "acme", private: true, defaultBranch: "main", updatedAt: "2026-12-08T00:00:00Z" });
  m.client.listGithubRepositories.mockResolvedValue({ ok: true, data: { repositories: [repo("acme/api"), repo("acme/web")] } });
  const { rerender, container } = render(createElement(AgentChatView, {}));
  // The chip's select lives in the collapsed context panel, so it is found by its help id.
  const chip = () => container.querySelector<HTMLSelectElement>('select[data-help-id="agent.workspace.repository"]')?.value;
  await waitFor(() => expect(chip()).toBe("acme/api"));
  rerender(createElement(AgentChatView, { requestedDraft: { ...handoff(false), repository: "ACME/web" } }));
  await waitFor(() => expect(chip()).toBe("acme/web"));
});
