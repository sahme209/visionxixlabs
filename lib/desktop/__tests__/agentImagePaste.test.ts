/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "screen.png", { type: "image/png" });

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
  m.prepare.mockImplementation(async (file: File) => ({ id: `img-${file.name}`, name: file.name, mediaType: "image/png", data: "iVBORw0KGgo=", previewUrl: "data:image/png;base64,iVBORw0KGgo=" }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function ready_() {
  await waitFor(() => expect((screen.getByRole("combobox", { name: "Agent conversation" }) as HTMLSelectElement).value).toBe("conversation-1"));
  await screen.findByRole("option", { name: "Fixture model" });
  return screen.getByRole("textbox", { name: "Agent request" }) as HTMLTextAreaElement;
}

it("pastes a screenshot as a thumbnail and sends it with the message, like Claude and Cursor", async () => {
  render(createElement(AgentChatView));
  const prompt = await ready_();
  fireEvent.paste(prompt, { clipboardData: { files: [png], types: ["Files"] } });
  const attached = await screen.findByRole("list", { name: "Attached images" });
  expect(within(attached).getByRole("img", { name: "screen.png" })).toBeTruthy();
  fireEvent.change(prompt, { target: { value: "What is wrong here?" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalledOnce());
  const call = m.client.sendAgentMessage.mock.calls[0];
  expect(call[1]).toBe("What is wrong here?");
  expect(call[6]).toEqual([expect.objectContaining({ name: "screen.png", mediaType: "image/png", data: "iVBORw0KGgo=" })]);
  // The thumbnail moves from the composer into the sent message.
  const message = await screen.findByRole("group", { name: "Your message" });
  expect(within(message).getByRole("img", { name: "screen.png" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Remove screen.png" })).toBeNull();
});

it("sends an image on its own with a short default request", async () => {
  render(createElement(AgentChatView));
  const prompt = await ready_();
  fireEvent.paste(prompt, { clipboardData: { files: [png], types: ["Files"] } });
  await screen.findByRole("img", { name: "screen.png" });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalledOnce());
  expect(m.client.sendAgentMessage.mock.calls[0][1]).toBe("Take a look at the attached image.");
});

it("removes an attached image before sending", async () => {
  render(createElement(AgentChatView));
  const prompt = await ready_();
  fireEvent.paste(prompt, { clipboardData: { files: [png], types: ["Files"] } });
  fireEvent.click(await screen.findByRole("button", { name: "Remove screen.png" }));
  expect(screen.queryByRole("list", { name: "Attached images" })).toBeNull();
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
});

it("leaves ordinary text pastes alone and explains unsupported files", async () => {
  render(createElement(AgentChatView));
  const prompt = await ready_();
  fireEvent.paste(prompt, { clipboardData: { files: [], types: ["text/plain"], getData: () => "hello" } });
  expect(m.prepare).not.toHaveBeenCalled();
  const pdf = new File(["%PDF"], "spec.pdf", { type: "application/pdf" });
  fireEvent.drop(prompt.closest(".agent-composer-box")!, { dataTransfer: { files: [pdf, png], types: ["Files"] } });
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringMatching(/Only PNG, JPEG, GIF and WebP/));
  await screen.findByRole("img", { name: "screen.png" });
});

it("shows saved image notes as chips instead of raw text", async () => {
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [{ id: "t1", role: "user", content: "Why is this red?\n\n[Attached image: build.png]", createdAt: "2026-10-16T00:00:00Z" }], actions: [] } });
  render(createElement(AgentChatView));
  const message = await screen.findByRole("group", { name: "Your message" });
  expect(within(message).getByText("Why is this red?")).toBeTruthy();
  expect(within(within(message).getByRole("list", { name: "Attached images" })).getByText("build.png")).toBeTruthy();
  expect(message.textContent).not.toContain("[Attached image:");
});
