/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
const m = vi.hoisted(() => ({ invoke: vi.fn(), preferences: vi.fn(), client: { subscribeContext: () => () => {}, getContextRevision: () => 0, config: {} as { sessionToken?: string }, hasAuth: vi.fn(), verifyCurrentCredential: vi.fn(), listWorkspaceMembers: vi.fn(), listAgentConversations: vi.fn(), getAgentConversation: vi.fn(), aiProviderStatus: vi.fn(), listAgentSkills: vi.fn(), listGithubRepositories: vi.fn(), listGithubBranches: vi.fn(), listGithubFiles: vi.fn(), listEnvironments: vi.fn(), sendAgentMessage: vi.fn(), createAgentConversation: vi.fn(), forkAgentConversation: vi.fn(), approveAgentAction: vi.fn(), rejectAgentAction: vi.fn(), deploymentRequests: vi.fn(), listDeploymentExecutions: vi.fn(), airflowConnection: vi.fn(), listAirflowAutomations: vi.fn(), usageSummary: vi.fn(), creditCheckout: vi.fn() }, shellOpen: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: m.shellOpen }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: m.invoke }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: m.client }));
vi.mock("../../../desktop/src/lib/useNativeMenuActions", () => ({ useNativeMenuActions: vi.fn(), useUpdateMenuCheck: () => {} }));
function chooseMode(name: string) { fireEvent.click(screen.getByRole("button", { name: /^Mode: / })); fireEvent.click(screen.getByRole("menuitemradio", { name: new RegExp(`^${name}`) })); }
vi.mock("../../../desktop/src/lib/preferences", () => ({ readDesktopPreferences: m.preferences, writeDesktopPreferences: vi.fn() }));
import { AgentChatView } from "../../../desktop/src/views/AgentChatView";
import App from "../../../desktop/src/App";
const ready = { ok: true, data: { providers: [{ provider: "vercel_gateway", models: [{ id: "fixture/model", label: "Fixture model", tier: "standard" }] }], policy: { enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: "fixture/model" }, fallbackOrder: ["vercel_gateway"] } } };
function branchSource(baseBranch: string, newBranchName: string) { return {kind: "github_branch", baseBranch, newBranchName, baseSha: "a".repeat(40)}; }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const summary = { id: "conversation-1", title: "Saved chat", createdAt: "2026-10-16T00:00:00Z", updatedAt: "2026-10-16T00:00:00Z", turnCount: 0 };
beforeEach(() => {
  vi.resetAllMocks(); m.invoke.mockRejectedValue(new Error("native_fixture_unavailable")); m.preferences.mockResolvedValue(null); window.localStorage.clear(); Element.prototype.scrollTo = vi.fn(); m.client.config = {};
  m.client.listWorkspaceMembers.mockResolvedValue({ ok: false, error: "fixture_members_unavailable" });
  m.client.listAgentConversations.mockResolvedValue({ ok: true, data: { conversations: [summary] } });
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [] } });
  m.client.aiProviderStatus.mockResolvedValue(ready);
  m.client.listAgentSkills.mockResolvedValue({ ok: true, data: { skills: [] } });
  m.client.listGithubRepositories.mockResolvedValue({ ok: true, data: { repositories: [{ id: "repo", fullName: "fixture/repository", defaultBranch: "main", visibility: "private" }] } });
  m.client.listGithubBranches.mockResolvedValue({ ok: true, data: { branches: [{ name: "main", protected: true }] } });
  m.client.listGithubFiles.mockResolvedValue({ ok: true, data: { files: [], truncated: false } });
  m.client.listEnvironments.mockResolvedValue({ ok: true, data: { environments: [{ id: "env-1", name: "Development", tier: "dev" }] } });
  m.client.sendAgentMessage.mockResolvedValue({ ok: true, data: { reply: "Fixture reply", proposal: null, usage: null } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function draft() { await waitFor(() => expect((screen.getByRole("combobox", { name: "Agent conversation" }) as HTMLSelectElement).value).toBe("conversation-1")); fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Keep this unsent request" } }); }
it("keeps mode and model in the composer under the prompt, like Claude and Cursor, while retaining the unsent request", async () => {
  render(createElement(AgentChatView)); await draft();
  const controls = screen.getByRole("group", {name:"Agent controls"});
  const model = screen.getByRole("combobox", {name:"Agent model"});
  const prompt = screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement;
  expect(prompt.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(controls.contains(model)).toBe(true);
  expect(prompt.closest(".agent-composer-box")?.contains(controls)).toBe(true);
  chooseMode("Engineer");
  expect(screen.getByRole("button",{name:"Mode: Engineer"})).toBeTruthy();
  expect(prompt.value).toBe("Keep this unsent request");
  expect((screen.getByRole("combobox", {name:"Agent conversation"}) as HTMLSelectElement).value).toBe("conversation-1");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("publishes ready model and context while conversation history is still loading", async () => {
  const history = deferred<unknown>(); m.client.listAgentConversations.mockReturnValue(history.promise);
  render(createElement(AgentChatView)); await openWorkspaceContext();
  await screen.findByRole("option", { name: "Fixture model" });
  await waitFor(() => expect((screen.getByRole("combobox", { name: "Active GitHub repository" }) as HTMLSelectElement).disabled).toBe(false));
  expect(screen.getByRole("option", { name: "Development · dev" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { history.resolve({ ok: true, data: { conversations: [summary] } }); });
});
it.each([{ ok: false, error: "provider_policy_unavailable" }, { ok: true, data: {} }])("keeps successful context usable and blocks click and Enter after unavailable model data %j", async failure => {
  m.client.aiProviderStatus.mockResolvedValue(failure); render(createElement(AgentChatView)); await openWorkspaceContext(); await draft();
  await screen.findByRole("button", { name: "Retry models" });
  expect((screen.getByRole("combobox", { name: "Active GitHub repository" }) as HTMLSelectElement).disabled).toBe(false);
  expect((screen.getByRole("combobox", { name: "Active deployment environment" }) as HTMLSelectElement).disabled).toBe(false);
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Send" })); fireEvent.keyDown(screen.getByRole("textbox", {name:"Agent request"}), { key: "Enter" });
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
});
it("retries only models without changing draft, conversation or selected context or sending", async () => {
  m.client.aiProviderStatus.mockResolvedValueOnce({ ok: false, error: "provider_policy_unavailable" }).mockResolvedValue(ready);
  render(createElement(AgentChatView)); await openWorkspaceContext(); await draft();
  fireEvent.change(screen.getByRole("combobox", { name: "Active deployment environment" }), { target: { value: "env-1" } });
  fireEvent.click(await screen.findByRole("button", { name: "Retry models" }));
  await screen.findByRole("option", { name: "Fixture model" });
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect((screen.getByRole("combobox", { name: "Active deployment environment" }) as HTMLSelectElement).value).toBe("env-1");
  expect(m.client.listAgentConversations).toHaveBeenCalledOnce(); expect(m.client.getAgentConversation).toHaveBeenCalledOnce();
  expect(m.client.listGithubRepositories).toHaveBeenCalledOnce(); expect(m.client.createAgentConversation).not.toHaveBeenCalled(); expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
});
it("distinguishes disabled policy and opens the precise Models destination", async () => {
  m.client.aiProviderStatus.mockResolvedValue({ ...ready, data: { ...ready.data, policy: { ...ready.data.policy, enabled: false } } });
  const open = vi.fn(); render(createElement(AgentChatView, { onOpenSettings: open })); await draft();
  await screen.findByText(/AI is turned off for this workspace/);
  fireEvent.click(screen.getByRole("button", { name: "Model settings" })); expect(open).toHaveBeenCalledWith("models");
  fireEvent.keyDown(screen.getByRole("textbox", {name:"Agent request"}), { key: "Enter" }); expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("distinguishes empty service catalog from disabled workspace policy", async () => {
  m.client.aiProviderStatus.mockResolvedValue({ ok: true, data: { providers: [], policy: { enabled: true, allowedProviders: [], modelSelections: {}, fallbackOrder: [] } } });
  render(createElement(AgentChatView)); await draft(); await screen.findByText(/No AI model is available on this service yet/);
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
});
it("accepts an approved service-managed default absent from the named catalog", async () => {
  m.client.aiProviderStatus.mockResolvedValue({ ok: true, data: { ...ready.data, policy: { ...ready.data.policy, modelSelections: { vercel_gateway: "service-default" } } } });
  render(createElement(AgentChatView)); await draft();
  await screen.findByRole("option", { name: /Service-managed default/ });
  fireEvent.keyDown(screen.getByRole("textbox", {name:"Agent request"}), { key: "Enter" }); await screen.findByText("Fixture reply");
  expect(m.client.sendAgentMessage.mock.calls[0][2]).toBe("vercel_gateway");
});
it("blocks new sends while model verification is loading", async () => {
  const pending = deferred<unknown>(); m.client.aiProviderStatus.mockReturnValue(pending.promise); render(createElement(AgentChatView));
  await draft(); await screen.findByText(/Checking workspace models/); fireEvent.keyDown(screen.getByRole("textbox", {name:"Agent request"}), { key: "Enter" });
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  await act(async () => { pending.resolve(ready); });
});
it("keeps Send available while a focus recheck of a verified model is in flight", async () => {
  render(createElement(AgentChatView)); await draft();
  await waitFor(() => expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false));
  const pending = deferred<unknown>(); m.client.aiProviderStatus.mockReturnValue(pending.promise);
  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(m.client.aiProviderStatus.mock.calls.length).toBeGreaterThan(1));
  expect(screen.queryByText(/Checking workspace models/)).toBeNull();
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  await act(async () => { pending.resolve({ ok: false, error: "unavailable" }); });
  await screen.findByText(/Workspace models could not be verified/);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("ignores an old model retry after credential replacement", async () => {
  const old = deferred<unknown>(); m.client.aiProviderStatus.mockResolvedValueOnce({ ok: false, error: "unavailable" }).mockReturnValueOnce(old.promise).mockResolvedValue({ ok: true, data: { ...ready.data, providers: [], policy: { enabled: false, allowedProviders: [], modelSelections: {}, fallbackOrder: [] } } });
  const view = render(createElement(AgentChatView)); await screen.findByText(/Workspace models could not be verified/); fireEvent.click(screen.getByRole("button", { name: "Retry models" }));
  m.client.config = { sessionToken: "replacement" }; view.rerender(createElement(AgentChatView)); await screen.findByText(/AI is turned off for this workspace/);
  await act(async () => { old.resolve(ready); }); expect(screen.queryByRole("option", { name: "Fixture model" })).toBeNull();
});
it("keeps a saved proposal rejectable while models are unavailable", async () => {
  m.client.aiProviderStatus.mockResolvedValue({ ok: false, error: "unavailable" });
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [{ id: "proposal", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } }] } });
  m.client.rejectAgentAction.mockResolvedValue({ ok: true, data: { status: "rejected" } });
  render(createElement(AgentChatView)); fireEvent.click(await screen.findByRole("button", { name: "Reject" })); await screen.findByText(/Create a branch — rejected/);
  expect(screen.getByRole("button", { name: "Retry models" })).toBeTruthy(); expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("shows an uncertain approved action without offering to execute that approval again", async () => {
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [{ id: "proposal", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change", _review: branchSource("main", "change") } }] } });
  m.client.approveAgentAction.mockResolvedValue({ ok: true, data: { status: "failed", errorMessage: "action_outcome_unknown" } });
  render(createElement(AgentChatView));
  fireEvent.click(await screen.findByRole("button", { name: "Record approval" }));
  await screen.findByText(/Action outcome unconfirmed/);
  expect(screen.getByText(/this approval cannot execute again/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Record approval" })).toBeNull();
  expect(m.client.approveAgentAction).toHaveBeenCalledTimes(1);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("allows repository selection while the independent environment catalog is delayed", async () => {
  const environments = deferred<unknown>(); m.client.listEnvironments.mockReturnValue(environments.promise);
  render(createElement(AgentChatView)); await openWorkspaceContext(); await screen.findByRole("option", { name: "fixture/repository · private" });
  expect((screen.getByRole("combobox", { name: "Active GitHub repository" }) as HTMLSelectElement).disabled).toBe(false);
  await act(async () => { environments.resolve({ ok: true, data: { environments: [] } }); });
});
it("does not erase an environment failure when repository branches load successfully", async () => {
  m.client.listEnvironments.mockResolvedValue({ ok: false, error: "unavailable" }); render(createElement(AgentChatView)); await openWorkspaceContext();
  await screen.findByRole("option", { name: "main · protected" }); await screen.findByText(/Deployment environments could not be loaded/);
});
it.each([{ ok: false, error: "provider_policy_unavailable" }, { ok: true, data: {} }])("opens Settings Models through the real App callback and retries its failed lookup before returning to Agent %j", async failure => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ ok: true, data: { kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: { allowed: true, code: "active", title: "Access active", message: "Fixture", billingStatus: "no_plan", planTier: "trial" } } });
  m.client.aiProviderStatus.mockResolvedValueOnce({ ...ready, data: { ...ready.data, policy: { ...ready.data.policy, enabled: false } } }).mockResolvedValueOnce(failure).mockResolvedValue(ready);
  render(createElement(App)); fireEvent.click(await screen.findByRole("button", {name: "Work with the Agent"})); fireEvent.click(await screen.findByRole("button", { name: "Model settings" }));
  await screen.findByRole("heading", { name: "Models" });
  await screen.findByRole("alert");
  expect(screen.queryByText(/No AI model is available on this service yet/)).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await screen.findByRole("switch", { name: "Disable Fixture model" });
  fireEvent.click(screen.getByRole("button", { name: "Back to workspace" })); await screen.findByRole("option", { name: "Fixture model" });
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled(); expect(m.client.createAgentConversation).not.toHaveBeenCalled();
});
it("sends an approved alternate Gateway choice as the optional fifth argument in both composer modes",async()=>{
 m.client.listGithubFiles.mockResolvedValue({ok:true,data:{files:[{path:"src/verified.ts",size:12}],truncated:false}});
 const data={...ready.data,providers:[{provider:"vercel_gateway",models:[...ready.data.providers[0].models,{id:"xai/grok-4",label:"Grok",tier:"standard"}]}],policy:{...ready.data.policy,gatewaySelection:{version:1,defaultModelId:"fixture/model",approvedModelIds:["fixture/model","xai/grok-4"]}}};m.client.aiProviderStatus.mockResolvedValue({ok:true,data});render(createElement(AgentChatView));await screen.findByRole("option",{name:"Grok"});fireEvent.change(screen.getByRole("combobox",{name:"Agent model"}),{target:{value:JSON.stringify(["vercel_gateway","xai/grok-4"])}});await draft();fireEvent.click(screen.getByRole("button",{name:"Send"}));await waitFor(()=>expect(m.client.sendAgentMessage).toHaveBeenCalledWith("conversation-1","Keep this unsent request","vercel_gateway",expect.objectContaining({mode:"chat"}),"xai/grok-4",expect.objectContaining({signal:expect.anything(),onDraft:expect.any(Function)})));await openAgentConfiguration();fireEvent.click(screen.getByRole("button",{name:"Edit repository file"}));expect((screen.getByRole("combobox",{name:"Agent model"})as HTMLSelectElement).value).toBe(JSON.stringify(["vercel_gateway","xai/grok-4"]));
 await screen.findByRole("option",{name:"src/verified.ts"});fireEvent.change(screen.getByRole("combobox",{name:"Repository file"}),{target:{value:"src/verified.ts"}});fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}),{target:{value:"Review this file"}});await waitFor(()=>expect((screen.getByRole("button",{name:"Send"})as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByRole("button",{name:"Send"}));await waitFor(()=>expect(m.client.sendAgentMessage).toHaveBeenLastCalledWith("conversation-1","Review this file","vercel_gateway",expect.objectContaining({mode:"code",filePath:"src/verified.ts"}),"xai/grok-4",expect.objectContaining({signal:expect.anything(),onDraft:expect.any(Function)})));
});
it("remembers only a still-approved choice within its verified workspace",async()=>{
 Object.assign(m.client.config,{apiBase:"https://visionxixlabs.com"});const identity={organizationId:"verified-one"} as never;
 m.client.aiProviderStatus.mockResolvedValue({ok:true,data:{...ready.data,providers:[{provider:"vercel_gateway",models:[...ready.data.providers[0].models,{id:"xai/grok-4",label:"Grok",tier:"standard"}]}],policy:{...ready.data.policy,gatewaySelection:{version:1,defaultModelId:"fixture/model",approvedModelIds:["fixture/model","xai/grok-4"]}}}});
 const view=render(createElement(AgentChatView,{identity}));await screen.findByRole("option",{name:"Grok"});const chosen=JSON.stringify(["vercel_gateway","xai/grok-4"]);fireEvent.change(screen.getByRole("combobox",{name:"Agent model"}),{target:{value:chosen}});view.unmount();render(createElement(AgentChatView,{identity}));await waitFor(()=>expect((screen.getByRole("combobox",{name:"Agent model"})as HTMLSelectElement).value).toBe(chosen));
 m.client.aiProviderStatus.mockResolvedValue(ready);fireEvent(window,new Event("focus"));await waitFor(()=>expect((screen.getByRole("combobox",{name:"Agent model"})as HTMLSelectElement).value).toBe(JSON.stringify(["vercel_gateway","fixture/model"])));expect(screen.getByText(/Your previous model is no longer available/)).toBeTruthy();
});


it.each(["chat", "code"])("shows real-time %s drafts without granting approval authority", async mode => {
  const completion = deferred<unknown>();
  m.client.sendAgentMessage.mockImplementation((...args) => { args[5].onDraft("Reviewing the selected code"); return completion.promise; });
  m.client.listGithubFiles.mockResolvedValue({ ok: true, data: { files: [{ path: "src/app.ts", size: 10 }], truncated: false } });
  render(createElement(AgentChatView)); await draft();
  if (mode === "code") {
    await openAgentConfiguration(); fireEvent.click(screen.getByRole("button", { name: "Edit repository file" }));
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Repository file" }) as HTMLSelectElement).disabled).toBe(false));
    await screen.findByRole("option", { name: "src/app.ts" });
    fireEvent.change(screen.getByRole("combobox", { name: "Repository file" }), { target: { value: "src/app.ts" } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("Reviewing the selected code");
  expect(within(screen.getByRole("group", { name: "Agent response in progress" })).getByRole("status").textContent).toMatch(/I'm writing my answer/);
  expect(screen.queryByRole("button", { name: "Record approval" })).toBeNull();
  expect(m.client.sendAgentMessage.mock.calls[0][3]).toMatchObject({ mode, ...(mode === "code" ? { filePath: "src/app.ts" } : {}) });
  await act(async () => { completion.resolve({ ok: true, data: { reply: "Reviewed change ready", proposal: { id: "p", toolName: "commit_github_file", argsJson: { repositoryFullName: "fixture/repository", branch: "main", path: "src/app.ts", content: "new code" }, riskLevel: "medium", status: "proposed" }, usage: null } }); });
  await screen.findByText("Reviewed change ready");
  expect(screen.queryByText("Reviewing the selected code")).toBeNull();
  expect(screen.getByRole("button", { name: "Record approval" })).toBeTruthy();
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
});
it("stops an in-flight draft and ignores later text without retrying or presenting success", async () => {
  const completion = deferred<unknown>();
  let streaming!: { signal: AbortSignal; onDraft: (text: string) => void };
  m.client.sendAgentMessage.mockImplementation((...args) => { streaming = args[5]; streaming.onDraft("Partial explanation"); return completion.promise; });
  render(createElement(AgentChatView)); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("Partial explanation");
  fireEvent.click(screen.getByRole("button", { name: "Stop response" }));
  expect(streaming.signal.aborted).toBe(true);
  await act(async () => { streaming.onDraft("Late stale draft"); completion.resolve({ ok: false, error: "Request stopped" }); });
  expect(screen.queryByText("Late stale draft")).toBeNull();
  expect(screen.queryByText("Partial explanation")).toBeNull();
  expect(m.client.sendAgentMessage).toHaveBeenCalledOnce(); expect(m.client.approveAgentAction).not.toHaveBeenCalled();
});


it("reloads the saved conversation after interruption without resending or approving", async () => {
  m.client.sendAgentMessage.mockResolvedValue({ ok: false, error: "Response interrupted. Reload the conversation." });
  render(createElement(AgentChatView)); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const reload = await screen.findByRole("button", { name: "Reload saved conversation" });
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary,
    turns: [{ id: "saved-reply", role: "assistant", content: "Saved server explanation", actionProposalId: null, createdAt: "2026-10-20T00:00:00Z" }],
    actions: [{ id: "saved-proposal", toolName: "commit_github_file", argsJson: { path: "src/app.ts" }, riskLevel: "medium", status: "proposed", resultJson: null, errorMessage: null, createdAt: "2026-10-20T00:00:00Z" }],
  } });
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Keep my unsent follow-up" } });
  fireEvent.click(reload);
  await screen.findByText("Saved server explanation");
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep my unsent follow-up");
  expect(screen.queryByText("Response interrupted. Reload the conversation.")).toBeNull();
  expect(screen.getByRole("button", { name: "Record approval" })).toBeTruthy();
  expect(m.client.getAgentConversation).toHaveBeenCalledTimes(2);
  expect(m.client.sendAgentMessage).toHaveBeenCalledOnce();
  expect(m.client.approveAgentAction).not.toHaveBeenCalled(); expect(m.client.createAgentConversation).not.toHaveBeenCalled();
});
it("opens Agent permissions in Settings without resending or discarding the current draft", async () => {
  const open = vi.fn(); render(createElement(AgentChatView, { onOpenSettings: open })); await draft();
  await openAgentConfiguration();
  fireEvent.click(screen.getByRole("button", { name: "Agent permissions" }));
  expect(open).toHaveBeenCalledExactlyOnceWith("agents");
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("preserves the actual App composer, profile and environment across an in-app Settings visit", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ ok: true, data: { kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: { allowed: true, code: "active", title: "Access active", message: "Fixture", billingStatus: "no_plan", planTier: "trial" } } });
  render(createElement(App)); fireEvent.click(await screen.findByRole("button", {name: "Work with the Agent"})); await openWorkspaceContext(); await draft();
  await openAgentConfiguration();
  fireEvent.change(screen.getByRole("combobox", { name: "Specialized Agent" }), { target: { value: "code_review" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Active deployment environment" }), { target: { value: "env-1" } });
  await openAgentConfiguration();
  fireEvent.click(screen.getByRole("button", { name: "Agent permissions" }));
  await screen.findByRole("heading", { name: "Agents" });
  expect(screen.queryByRole("navigation", { name: "Deployment workspace" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back to workspace" }));
  await screen.findByRole("option", { name: "Fixture model" });
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  await openAgentConfiguration();
  expect((screen.getByRole("combobox", { name: "Specialized Agent" }) as HTMLSelectElement).value).toBe("code_review");
  expect((screen.getByRole("combobox", { name: "Active deployment environment" }) as HTMLSelectElement).value).toBe("env-1");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("leaving the Agent keeps a running request going and shows its result on return, keeping the unsent follow-up", async () => {
  const completion = deferred<unknown>(); let signal!: AbortSignal;
  m.client.sendAgentMessage.mockImplementation((...args) => { signal = args[5].signal; args[5].onDraft("Partial"); return completion.promise; });
  const view = render(createElement(AgentChatView, { active: true })); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" })); await screen.findByText("Partial");
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Unsent follow-up" } });
  view.rerender(createElement(AgentChatView, { active: false }));
  // Like Claude, Codex or Grok: looking at another screen never stops work already running.
  expect(signal.aborted).toBe(false);
  await act(async () => { completion.resolve({ ok: true, data: { reply: "Finished while away", proposal: { id: "late", toolName: "commit_github_file", argsJson: {}, riskLevel: "medium", status: "proposed" } } }); });
  view.rerender(createElement(AgentChatView, { active: true }));
  expect(await screen.findByText("Finished while away")).toBeTruthy();
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Unsent follow-up");
  expect(m.client.sendAgentMessage).toHaveBeenCalledOnce();
});
it("requires recovery and settlement before another send after a stopped request", async () => {
  let rejectOld!: (reason: Error) => void;
  const old = new Promise<never>((_resolve, reject) => { rejectOld = reject; });
  m.client.sendAgentMessage.mockImplementationOnce((...args) => { args[5].onDraft("Old pending response"); return old; });
  const view = render(createElement(AgentChatView, { active: true })); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" })); await screen.findByText("Old pending response");
  fireEvent.click(screen.getByRole("button", { name: "Stop response" }));
  m.client.sendAgentMessage.mockResolvedValue({ ok: false, error: "Current request budget refusal" });
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "New request" } });
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", {name: "Reload saved conversation"}));
  await waitFor(() => expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1); // Abort is not settlement.
  await act(async () => { rejectOld(new Error("Old transport failed")); });
  expect(screen.queryByText("Old transport failed")).toBeNull();
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("New request");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss retained copy" }));
  fireEvent.click(screen.getByRole("button", { name: "Send" })); await screen.findByText("Current request budget refusal");
  expect(screen.getByText("Current request budget refusal")).toBeTruthy();
});
it("does not install stale evidence from a stopped request's delayed history refresh", async () => {
  const old = deferred<unknown>();
  const view = render(createElement(AgentChatView, { active: true })); await draft();
  m.client.getAgentConversation.mockReturnValueOnce(old.promise);
  m.client.sendAgentMessage.mockResolvedValue({ ok: true, data: { reply: "First accepted reply", proposal: null, usage: null } });
  fireEvent.click(screen.getByRole("button", { name: "Send" })); await screen.findByText("First accepted reply");
  fireEvent.click(screen.getByRole("button", { name: "Stop response" }));
  m.client.sendAgentMessage.mockResolvedValue({ ok: false, error: "Current request budget refusal" });
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "New request" } });
  await waitFor(() => expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", {name: "Reload saved conversation"}));
  await waitFor(() => expect(m.client.getAgentConversation).toHaveBeenCalledTimes(3));
  await waitFor(() => expect((screen.getByRole("button", {name: "Send"}) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
  await act(async () => { old.resolve({ ok: true, data: { ...summary, turns: [], actions: [{ id: "stale", toolName: "read_github_file", argsJson: { repositoryFullName: "fixture/repository", branch: "main", path: "stale-probe.ts" }, riskLevel: "low", status: "executed", resultJson: { content: "Old evidence" }, errorMessage: null, createdAt: "2026-10-20" }] } }); });
  expect(screen.queryByText(/stale-probe.ts/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Send" })); await screen.findByText("Current request budget refusal");
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(2);
});

it("opens recorded repository evidence inside the Agent without another service request", async () => {
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [{ id: "read-record", toolName: "read_github_file", argsJson: {path: "src/main.ts"}, resultJson: { path: "src/main.ts", content: "recorded source", sha: "saved-sha" }, riskLevel: "low", status: "executed" }] } });
  render(createElement(AgentChatView));
  // Evidence lives in the Details side panel, closed by default in a narrow window.
  fireEvent.click(await screen.findByRole("button", { name: /^Details/ }));
  const disclosure = await screen.findByText("Inspect recorded repository evidence");
  const reads = m.client.getAgentConversation.mock.calls.length;
  fireEvent.click(disclosure);
  expect(screen.getByText("recorded source")).toBeTruthy();
  expect(m.client.getAgentConversation).toHaveBeenCalledTimes(reads);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
});

it("retains an unsaved local file across actual App navigation without another file read", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ ok: true, data: { kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: { allowed: true, code: "active", title: "Access active", message: "Fixture", billingStatus: "no_plan", planTier: "trial" } } });
  m.invoke.mockImplementation(async (command: string) => {
    if (command === "default_repos_directory") return "/owned";
    if (command === "list_local_repositories") return ["/owned/A"];
    if (command === "repository_status") return {rootPath: "/owned/A", repositoryFullName: "fixture/repository", branch: "feature", ahead: 0, behind: 0, changedFiles: []};
    if (command === "list_repository_files") return ["main.ts"];
    if (command === "detect_repository_checks") return [];
    if (command === "read_repository_file") return "saved local content";
    throw new Error(`Unexpected command ${command}`);
  });
  render(createElement(App)); fireEvent.click(await screen.findByRole("button", {name: "Work with the Agent"}));
  await openAgentConfiguration();
  await screen.findByRole("button", {name: "Agent permissions"});
  fireEvent.click(screen.getByRole("button", {name: "Repositories"}));
  fireEvent.click(await screen.findByRole("button", {name: "Open local editor"}));
  fireEvent.click(await screen.findByRole("button", {name: "main.ts"}));
  fireEvent.change(await screen.findByRole("textbox", {name: "Editing main.ts"}), {target: {value: "unsaved local draft"}});
  fireEvent.click(screen.getByRole("button", {name: "Agent"}));
  fireEvent.click(screen.getByRole("button", {name: "Repositories"}));
  expect((await screen.findByRole("textbox", {name: "Editing main.ts"}) as HTMLTextAreaElement).value).toBe("unsaved local draft");
  expect(m.invoke.mock.calls.filter(([command]) => command === "read_repository_file")).toHaveLength(1);
  expect(m.invoke.mock.calls.filter(([command]) => command === "write_repository_file")).toHaveLength(0);
});

it("keeps unsent prompts separate when switching conversations", async () => {
  const second = {...summary, id: "conversation-2", title: "Second task"};
  m.client.listAgentConversations.mockResolvedValue({ok: true, data: {conversations: [summary, second]}});
  m.client.getAgentConversation.mockImplementation(async (id: string) => ({ok: true, data: {...summary, id, turns: [], actions: []}}));
  render(createElement(AgentChatView)); await draft();
  fireEvent.change(screen.getByRole("combobox", {name: "Agent conversation"}), {target: {value: second.id}});
  await waitFor(() => expect((screen.getByRole("combobox", {name: "Agent conversation"}) as HTMLSelectElement).value).toBe(second.id));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("");
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), {target: {value: "Second unsent task"}});
  fireEvent.change(screen.getByRole("combobox", {name: "Agent conversation"}), {target: {value: summary.id}});
  await waitFor(() => expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request"));
  fireEvent.change(screen.getByRole("combobox", {name: "Agent conversation"}), {target: {value: second.id}});
  await waitFor(() => expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Second unsent task"));
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("preserves the previous unsent prompt when starting a new chat", async () => {
  m.client.createAgentConversation.mockResolvedValue({ok: true, data: {...summary, id: "new-chat"}});
  m.client.getAgentConversation.mockImplementation(async (id: string) => ({ok: true, data: {...summary, id, turns: [], actions: []}}));
  render(createElement(AgentChatView)); await draft();
  fireEvent.click(screen.getByRole("button", {name: "New chat"}));
  await waitFor(() => expect((screen.getByRole("combobox", {name: "Agent conversation"}) as HTMLSelectElement).value).toBe("new-chat"));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("");
  fireEvent.change(screen.getByRole("combobox", {name: "Agent conversation"}), {target: {value: summary.id}});
  await waitFor(() => expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request"));
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("blocks overflowing draft navigation without discarding or creating a chat", async () => {
  render(createElement(AgentChatView)); await draft();
  const prompt = "x".repeat(500001);
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), {target: {value: prompt}});
  fireEvent.click(screen.getByRole("button", {name: "New chat"}));
  expect(screen.getByText(/Local draft capacity reached/)).toBeTruthy();
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe(prompt);
  expect(m.client.createAgentConversation).not.toHaveBeenCalled();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("preserves the current prompt after a failed conversation switch", async () => {
  m.client.listAgentConversations.mockResolvedValue({ok: true, data: {conversations: [summary, {...summary, id: "other"}]}});
  render(createElement(AgentChatView)); await draft();
  m.client.getAgentConversation.mockResolvedValueOnce({ok: false, error: "fixture_failure"});
  fireEvent.change(screen.getByRole("combobox", {name: "Agent conversation"}), {target: {value: "other"}});
  await screen.findByText("The selected conversation could not be verified.");
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect((screen.getByRole("combobox", {name: "Agent conversation"}) as HTMLSelectElement).value).toBe(summary.id);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("keeps skill shortcuts absent after returning to the Agent and preserves the prompt", async () => {
  const skill = {id: "safe-repository-change", name: "Safe repository change", description: "Existing workflow", category: "GitHub", toolNames: ["read_github_file"], status: "enabled", installedAt: null, updatedAt: null};
  const view = render(createElement(AgentChatView, {active: true})); await draft();
  view.rerender(createElement(AgentChatView, {active: false}));
  m.client.listAgentSkills.mockResolvedValue({ok: true, data: {skills: [skill]}});
  view.rerender(createElement(AgentChatView, {active: true}));
  await waitFor(() => expect(m.client.listAgentSkills).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("button", {name: "/safe-repository-change"})).toBeNull();
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("refreshes a failed skill lookup on focus without adding composer controls or sending", async () => {
  m.client.listAgentSkills.mockResolvedValueOnce({ok: false, error: "unavailable"}).mockResolvedValue({ok: true, data: {skills: []}});
  render(createElement(AgentChatView)); await draft();
  await waitFor(() => expect(m.client.listAgentSkills).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("button", {name: "Retry skills"})).toBeNull();
  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(m.client.listAgentSkills).toHaveBeenCalledTimes(2));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("rejects late enabled-skill shortcuts after leaving and returning with a newer catalog", async () => {
  const old = deferred<{ok: true; data: {skills: unknown[]}}>();
  m.client.listAgentSkills.mockReturnValueOnce(old.promise).mockResolvedValue({ok: true, data: {skills: []}});
  const view = render(createElement(AgentChatView, {active: true})); await draft();
  view.rerender(createElement(AgentChatView, {active: false}));
  view.rerender(createElement(AgentChatView, {active: true}));
  await waitFor(() => expect(m.client.listAgentSkills).toHaveBeenCalledTimes(2));
  await act(async () => {old.resolve({ok: true, data: {skills: [{id: "stale-skill", status: "enabled"}]}});});
  expect(screen.queryByRole("button", {name: "/stale-skill"})).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("hides previously enabled shortcuts when focus refresh cannot verify installation storage", async () => {
  const skill = {id: "safe-repository-change", name: "Safe repository change", status: "enabled"};
  m.client.listAgentSkills.mockResolvedValueOnce({ok: true, data: {skills: [skill]}}).mockResolvedValue({ok: true, data: {skills: [skill], storageAvailable: false}});
  render(createElement(AgentChatView));
  await waitFor(() => expect(m.client.listAgentSkills).toHaveBeenCalledTimes(1));
  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(m.client.listAgentSkills).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("button", {name: "Retry skills"})).toBeNull();
  expect(screen.queryByRole("button", {name: "/safe-repository-change"})).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("applies a context-bound marketplace skill once after verifying enabled installation without sending", async () => {
  m.client.listAgentSkills.mockResolvedValue({ok: true, data: {skills: [{id: "safe-repository-change", status: "enabled"}]}});
  const view = render(createElement(AgentChatView)); await draft();
  const request = {skillId: "safe-repository-change", context: m.client.config};
  view.rerender(createElement(AgentChatView, {requestedSkill: request}));
  await waitFor(() => expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("/safe-repository-change Keep this unsent request"));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), {target: {value: "Later unsent edits"}});
  view.rerender(createElement(AgentChatView, {requestedSkill: request}));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Later unsent edits");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("rejects a marketplace intent from a different credential context", async () => {
  m.client.listAgentSkills.mockResolvedValue({ok: true, data: {skills: [{id: "safe-repository-change", status: "enabled"}]}});
  const view = render(createElement(AgentChatView)); await draft();
  view.rerender(createElement(AgentChatView, {requestedSkill: {skillId: "safe-repository-change", context: {}}}));
  await screen.findByText(/Skill selection belongs to a different sign-in/);
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("connects an enabled marketplace skill to the actual App's retained Agent draft", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true, code: "active", title: "Access active", message: "Fixture", billingStatus: "no_plan", planTier: "trial"}}});
  m.client.listAgentSkills.mockResolvedValue({ok: true, data: {skills: [{id: "safe-repository-change", name: "Safe repository change", description: "Existing workflow", category: "GitHub", toolNames: ["read_github_file"], status: "enabled"}]}});
  render(createElement(App)); fireEvent.click(await screen.findByRole("button", {name: "Work with the Agent"})); await draft();
  fireEvent.click(screen.getByRole("button", {name: "Apps & Skills"}));
  fireEvent.click(await screen.findByRole("button", {name: "Use in Agent"}));
  await waitFor(() => expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("/safe-repository-change Keep this unsent request"));
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
});
it("rejects an unverified marketplace skill without modifying the draft", async () => {
  const view = render(createElement(AgentChatView)); await draft();
  view.rerender(createElement(AgentChatView, {requestedSkill: {skillId: "missing-skill", context: m.client.config}}));
  await screen.findByText(/selected skill is not verified as enabled/);
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("waits for the fresh activation catalog before applying a marketplace handoff", async () => {
  const skill = {id: "safe-repository-change", status: "enabled"};
  const fresh = deferred<{ok: true; data: {skills: unknown[]}}>();
  m.client.listAgentSkills.mockResolvedValueOnce({ok: true, data: {skills: [skill]}}).mockReturnValueOnce(fresh.promise);
  const view = render(createElement(AgentChatView, {active: true})); await draft();
  await waitFor(() => expect(m.client.listAgentSkills).toHaveBeenCalledTimes(1));
  view.rerender(createElement(AgentChatView, {active: false}));
  view.rerender(createElement(AgentChatView, {active: true, requestedSkill: {skillId: skill.id, context: m.client.config}}));
  await waitFor(() => expect(m.client.listAgentSkills).toHaveBeenCalledTimes(2));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  await act(async () => {fresh.resolve({ok: true, data: {skills: []}});});
  await screen.findByText(/selected skill is not verified as enabled/);
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("prepares local selected code once in read-only mode without sending or replacing the existing prompt", async () => {
  const view = render(createElement(AgentChatView)); await draft();
  const request = {context: m.client.config, path: "src/main.ts", excerpt: "const answer = 42;"};
  view.rerender(createElement(AgentChatView, {requestedLocalCode: request}));
  await waitFor(() => expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toContain('"excerpt":"const answer = 42;"'));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toMatch(/^Keep this unsent request\n\n/);
  await openAgentConfiguration();
  expect((screen.getByRole("combobox", {name: "Specialized Agent"}) as HTMLSelectElement).value).toBe("code_review");
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), {target: {value: "Later draft"}});
  view.rerender(createElement(AgentChatView, {requestedLocalCode: request}));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Later draft");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
});
it("rejects a selected-code intent from a previous sign-in", async () => {
  const view = render(createElement(AgentChatView)); await draft();
  view.rerender(createElement(AgentChatView, {requestedLocalCode: {context: {}, path: "src/main.ts", excerpt: "PRIVATE SENTINEL"}}));
  await screen.findByText(/Local selection belongs to a different sign-in/);
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("connects confirmed local selection to the actual App Agent while retaining the local draft", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true, code: "active", title: "Access active", message: "Fixture", billingStatus: "no_plan", planTier: "trial"}}});
  m.invoke.mockImplementation(async (command: string) => {
    if (command === "default_repos_directory") return "/owned";
    if (command === "list_local_repositories") return ["/owned/A"];
    if (command === "repository_status") return {rootPath: "/owned/A", repositoryFullName: "fixture/repository", branch: "feature", ahead: 0, behind: 0, changedFiles: []};
    if (command === "list_repository_files") return ["main.ts"];
    if (command === "detect_repository_checks") return [];
    if (command === "read_repository_file") return "original code";
    throw new Error(`Unexpected command ${command}`);
  });
  render(createElement(App)); fireEvent.click(await screen.findByRole("button", {name: "Work with the Agent"})); await draft();
  fireEvent.click(screen.getByRole("button", {name: "Repositories"}));
  fireEvent.click(await screen.findByRole("button", {name: "Open local editor"}));
  fireEvent.click(await screen.findByRole("button", {name: "main.ts"}));
  const editor = await screen.findByRole("textbox", {name: "Editing main.ts"}) as HTMLTextAreaElement;
  fireEvent.change(editor, {target: {value: "unsaved selected code"}});
  editor.setSelectionRange(0, 7); fireEvent.select(editor);
  fireEvent.click(screen.getByRole("button", {name: "Ask Agent about selection"}));
  fireEvent.click(screen.getByRole("button", {name: "Prepare Agent draft"}));
  await waitFor(() => expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toContain('"excerpt":"unsaved"'));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toMatch(/^Keep this unsent request/);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name: "Repositories"}));
  expect((screen.getByRole("textbox", {name: "Editing main.ts"}) as HTMLTextAreaElement).value).toBe("unsaved selected code");
  expect(m.invoke.mock.calls.filter(([name]) => name === "write_repository_file")).toHaveLength(0);
});
it.each([false, true, "with-new-file"])("connects a saved AI file proposal to local review and explicit Save without approving GitHub (multi=%s)", async multi => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true, code: "active", title: "Access active", message: "Fixture", billingStatus: "no_plan", planTier: "trial"}}});
  const proposal = {id: "file-proposal", toolName: "commit_github_file", status: "proposed", riskLevel: "medium", argsJson: {repositoryFullName: "fixture/repository", branch: "feature", path: "main.ts", content: "proposed local change", _review: {kind: "github_file", baseSha: "blob-sha", baseContent: "original"}}};
  const action = multi ? {...proposal, toolName: "commit_github_files", argsJson: {repositoryFullName: "fixture/repository", branch: "feature", files: [{path: "main.ts", content: "proposed local change"}, {path: "other.ts", content: "second change"}], _review: {kind: "github_files", files: [{path: "main.ts", baseSha: "a", baseContent: "original"}, {path: "other.ts", baseSha: multi === "with-new-file" ? null : "b", baseContent: multi === "with-new-file" ? "" : "second original"}]}}} : proposal;
  m.client.getAgentConversation.mockResolvedValue({ok: true, data: {...summary, turns: [], actions: [action]}});
  m.invoke.mockImplementation(async (command: string) => {
    if (command === "default_repos_directory") return "/owned";
    if (command === "list_local_repositories") return ["/owned/A"];
    if (command === "repository_status") return {rootPath: "/owned/A", repositoryFullName: "fixture/repository", branch: "feature", ahead: 0, behind: 0, changedFiles: []};
    if (command === "list_repository_files") return ["main.ts"];
    if (command === "detect_repository_checks") return [];
    if (command === "read_repository_file") return "original";
    if (command === "write_repository_file") return;
    throw new Error(`Unexpected command ${command}`);
  });
  render(createElement(App)); fireEvent.click(await screen.findByRole("button", {name: "Work with the Agent"}));
  fireEvent.click(await screen.findByRole("button", {name: "Review in local editor"}));
  expect(screen.getByLabelText(multi ? "Agent proposed diff for main.ts" : "Agent proposed local diff")).toBeTruthy();
  if (multi) expect(screen.getByLabelText("Agent proposed diff for other.ts")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", {name: "main.ts"}));
  await screen.findByDisplayValue("original");
  fireEvent.click(screen.getByRole("button", {name: "Load editor draft"}));
  await screen.findByDisplayValue("proposed local change");
  expect(m.invoke.mock.calls.filter(([name]) => name === "write_repository_file")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", {name: "Save ⌘S"}));
  await waitFor(() => expect(m.invoke).toHaveBeenCalledWith("write_repository_file", {repositoryPath: "/owned/A", relativePath: "main.ts", content: "proposed local change", expectedContent: "original"}));
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("returns a failed native check receipt to an unsent scoped Agent prompt", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true, code: "active", title: "Access active", message: "Fixture", billingStatus: "no_plan", planTier: "trial"}}});
  m.invoke.mockImplementation(async (command: string) => {
    if (command === "default_repos_directory") return "/owned";
    if (command === "list_local_repositories") return ["/owned/A"];
    if (command === "repository_status") return {rootPath: "/owned/A", repositoryFullName: "fixture/repository", branch: "feature", ahead: 0, behind: 0, changedFiles: []};
    if (command === "list_repository_files") return ["main.ts"];
    if (command === "detect_repository_checks") return [{id: "npm:test", label: "Tests", command: "npm test", description: "fixture"}];
    if (command === "prepare_repository_check") return "owned-run";
    if (command === "run_repository_check") return {checkId: "npm:test", success: false, exitCode: 1, output: "test assertion failed", durationMs: 1};
    throw Error(`Unexpected command ${command}`);
  });
  render(createElement(App)); fireEvent.click(await screen.findByRole("button", {name: "Work with the Agent"})); await draft();
  fireEvent.click(screen.getByRole("button", {name: "Repositories"}));
  fireEvent.click(await screen.findByRole("button", {name: "Open local editor"}));
  fireEvent.click(await screen.findByRole("button", {name: "Tests"}));
  fireEvent.click(await screen.findByRole("button", {name: "Run check"}));
  await screen.findByText("test assertion failed");
  fireEvent.click(screen.getByRole("button", {name: "Prepare check output for Agent"}));
  fireEvent.click(await screen.findByRole("button", {name: "Prepare check draft"}));
  await waitFor(() => expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toContain('"excerpt":"test assertion failed"'));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toMatch(/^Keep this unsent request/);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
  expect(m.invoke.mock.calls.filter(([command]) => command === "run_repository_check")).toHaveLength(1);
});

it("opens the repository on its first visit from the shared Documentation journey", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ ok: true, data: { kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: { allowed: true, code: "active", title: "Access active", message: "Fixture", billingStatus: "no_plan", planTier: "trial" } } });
  m.invoke.mockImplementation(async (command: string) => {
    if (command === "default_repos_directory") return "/owned";
    if (command === "list_local_repositories") return ["/owned/A"];
    if (command === "repository_status") return {rootPath: "/owned/A", repositoryFullName: "fixture/repository", branch: "feature", ahead: 0, behind: 0, changedFiles: []};
    if (command === "list_repository_files") return ["main.ts"];
    if (command === "detect_repository_checks") return [];
    if (command === "read_repository_file") return "saved local content";
    throw new Error(`Unexpected command ${command}`);
  });
  render(createElement(App)); fireEvent.click(await screen.findByRole("button", {name: "Work with the Agent"}));
  await openAgentConfiguration();
  await screen.findByRole("button", {name: "Agent permissions"});
  fireEvent.click(screen.getByRole("button", {name: "Documentation"}));
  fireEvent.click(await screen.findByRole("button", {name: "Open repository"}));
  expect(await screen.findByRole("button", {name: "main.ts"})).toBeTruthy();
  expect(m.invoke.mock.calls.filter(([command]) => command === "write_repository_file")).toHaveLength(0);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("honors saved command-enter submission and preserves Enter, Shift and IME input", async () => {
  m.preferences.mockResolvedValue({ submit_with_command_enter: true });
  render(createElement(AgentChatView)); await draft();
  await screen.findByRole("option", { name: "Fixture model" });
  const input = screen.getByRole("textbox", {name:"Agent request"});
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.keyDown(input, { key: "Enter", metaKey: true, shiftKey: true });
  fireEvent.keyDown(input, { key: "Enter", metaKey: true, isComposing: true });
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter", metaKey: true });
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1));
});

it("applies a successfully changed keyboard preference to an already mounted composer", async () => {
  render(createElement(AgentChatView)); await draft();
  await screen.findByRole("option", { name: "Fixture model" });
  m.preferences.mockResolvedValue({ submit_with_command_enter: true });
  await act(async () => { window.dispatchEvent(new Event("axiom:preferences-changed")); });
  const input = screen.getByRole("textbox", {name:"Agent request"});
  fireEvent.keyDown(input, { key: "Enter" });
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1));
});

it("queues a follow-up during streaming and sends it only after a verified completion", async () => {
  const first = deferred<any>();
  m.client.sendAgentMessage.mockReturnValueOnce(first.promise).mockResolvedValue({ ok: true, data: { reply: "Follow-up done", proposal: null, usage: null } });
  render(createElement(AgentChatView)); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const input = screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement;
  expect(input.disabled).toBe(false);
  fireEvent.change(input, { target: { value: "Follow-up request" } });
  fireEvent.click(screen.getByRole("button", { name: "Queue message" }));
  expect(screen.getByText("Follow-up request")).toBeTruthy();
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { value: "Keep this separate draft" } });
  await act(async () => { first.resolve({ ok: true, data: { reply: "First done", proposal: null, usage: { decisionSteps: 1, inputTokens: 1, outputTokens: 1, totalTokens: 2 } } }); });
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(2));
  expect(m.client.sendAgentMessage.mock.calls[1][1]).toBe("Follow-up request");
  expect(input.value).toBe("Keep this separate draft");
});
it("retains queued text and pauses automatic continuation after an unverified response", async () => {
  const first = deferred<any>(); m.client.sendAgentMessage.mockReturnValue(first.promise);
  render(createElement(AgentChatView)); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Retain queued work" } });
  fireEvent.click(screen.getByRole("button", { name: "Queue message" }));
  await act(async () => { first.resolve({ ok: false, error: "network unavailable" }); });
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Retain queued work")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Resume queue" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit queued message" }));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Retain queued work");
});

it.each(["reported_failure", "thrown_failure"])("retains a failed request across saved-history reload without automatically retrying: %s", async failure => {
  if (failure === "reported_failure") m.client.sendAgentMessage.mockResolvedValue({ ok: false, error: "network unavailable" });
  else m.client.sendAgentMessage.mockRejectedValue(Error("synthetic transport failure"));
  render(createElement(AgentChatView)); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const restore = await screen.findByRole("button", { name: "Restore retained request" });
  expect((restore as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Reload saved conversation" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Restore retained request" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Restore retained request" }));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
});

it("never overwrites a newer draft with a retained failed request", async () => {
  const response = deferred<any>(); m.client.sendAgentMessage.mockReturnValue(response.promise);
  render(createElement(AgentChatView)); await draft(); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "My newer draft" } });
  await act(async () => { response.resolve({ ok: false, error: "network unavailable" }); });
  fireEvent.click(screen.getByRole("button", { name: "Reload saved conversation" }));
  await waitFor(() => expect(m.client.getAgentConversation).toHaveBeenCalledTimes(2));
  expect((screen.getByRole("button", { name: "Restore retained request" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("My newer draft");
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
});

it("removes the retained recovery copy when the service confirms the request", async () => {
  render(createElement(AgentChatView)); await draft(); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("Fixture reply");
  expect(screen.queryByRole("button", { name: "Restore retained request" })).toBeNull();
});

it("clears retained request text when the verified credential context changes", async () => {
  m.client.sendAgentMessage.mockResolvedValue({ ok: false, error: "network unavailable" });
  const view = render(createElement(AgentChatView)); await draft(); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("button", { name: "Restore retained request" });
  m.client.config = { sessionToken: "synthetic-other-credential" }; view.rerender(createElement(AgentChatView));
  await waitFor(() => expect((screen.getByRole("combobox", { name: "Agent conversation" }) as HTMLSelectElement).value).toBe("conversation-1"));
  expect(screen.queryByRole("button", { name: "Restore retained request" })).toBeNull();
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("");
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
});

it("recovers an interrupted request only as a draft after saved-history review", async () => {
  const response = deferred<any>(); let signal!: AbortSignal;
  m.client.sendAgentMessage.mockImplementation((...args) => { signal = args[5].signal; return response.promise; });
  render(createElement(AgentChatView)); await draft(); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.click(screen.getByRole("button", { name: "Stop response" })); expect(signal.aborted).toBe(true);
  await act(async () => { response.resolve({ ok: false, error: "canceled" }); });
  expect((screen.getByRole("button", { name: "Restore retained request" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Reload saved conversation" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Restore retained request" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Restore retained request" }));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request"); expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
});

it("retains a dispatched queued request when that response fails", async () => {
  const first = deferred<any>(); m.client.sendAgentMessage.mockReturnValueOnce(first.promise).mockResolvedValue({ ok: false, error: "network unavailable" });
  render(createElement(AgentChatView)); await draft(); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Queued request to recover" } }); fireEvent.click(screen.getByRole("button", { name: "Queue message" }));
  await act(async () => { first.resolve({ ok: true, data: { reply: "First confirmed", proposal: null, usage: { decisionSteps: 1, inputTokens: 1, outputTokens: 1, totalTokens: 2 } } }); });
  await screen.findByRole("button", { name: "Restore retained request" }); expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Reload saved conversation" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Restore retained request" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Restore retained request" }));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Queued request to recover"); expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(2);
});

it("refuses recovery-copy capacity overflow before dispatch without discarding the input", async () => {
  render(createElement(AgentChatView)); await draft(); const large = "x".repeat(500001);
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: large } }); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText(/Recovery draft capacity reached/);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled(); expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe(large);
});

it("dismisses only the retained copy while keeping recovery required and leaving a new draft intact", async () => {
  m.client.sendAgentMessage.mockResolvedValue({ ok: false, error: "network unavailable" });
  render(createElement(AgentChatView)); await draft(); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("button", { name: "Dismiss retained copy" }); fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "My separate draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Dismiss retained copy" }));
  expect(screen.queryByRole("button", { name: "Restore retained request" })).toBeNull();
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("My separate draft");
  expect(screen.getByRole("button", { name: "Reload saved conversation" })).toBeTruthy(); expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
});

it("does not silently replace an unconfirmed request with different work after history reload", async () => {
  m.client.sendAgentMessage.mockResolvedValueOnce({ ok: false, error: "network unavailable" }).mockResolvedValue({ ok: true, data: { reply: "New request confirmed", proposal: null, usage: null } });
  render(createElement(AgentChatView)); await draft(); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("button", { name: "Restore retained request" }); fireEvent.click(screen.getByRole("button", { name: "Reload saved conversation" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Restore retained request" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Different new work" } }); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1); expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Different new work");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss retained copy" })); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("New request confirmed"); expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(2);
});

it("pauses queued work at a new approval proposal instead of executing the follow-up", async () => {
  const first = deferred<any>(); m.client.sendAgentMessage.mockReturnValue(first.promise);
  render(createElement(AgentChatView)); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Wait for review" } });
  fireEvent.click(screen.getByRole("button", { name: "Queue message" }));
  await act(async () => { first.resolve({ ok: true, data: { reply: "Review required", proposal: { id: "review-1", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: {} }, usage: { decisionSteps: 1, inputTokens: 1, outputTokens: 1, totalTokens: 2 } } }); });
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
  expect((screen.getByRole("button", { name: "Resume queue" }) as HTMLButtonElement).disabled).toBe(true);
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
  expect(screen.getByText("Wait for review")).toBeTruthy();
});
it("interrupt retains the follow-up and requires recovery instead of starting a concurrent request", async () => {
  m.preferences.mockResolvedValue({ new_message_behavior: "interrupt" });
  const first = deferred<any>(); let signal!: AbortSignal;
  m.client.sendAgentMessage.mockImplementation((...args) => { signal = args[5].signal; return first.promise; });
  render(createElement(AgentChatView)); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Interrupted follow-up" } });
  fireEvent.click(screen.getByRole("button", { name: "Interrupt & queue" }));
  expect(signal.aborted).toBe(true);
  await act(async () => { first.resolve({ ok: false, error: "canceled" }); });
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Interrupted follow-up")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Resume queue" }) as HTMLButtonElement).disabled).toBe(true);
});
it("does not lose an existing draft when editing queued work", async () => {
  const first = deferred<any>(); m.client.sendAgentMessage.mockReturnValue(first.promise);
  render(createElement(AgentChatView)); await draft(); fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Queued text" } });
  fireEvent.click(screen.getByRole("button", { name: "Queue message" }));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Separate draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Edit queued message" }));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Separate draft");
  expect(screen.getByText("Queued text")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove queued message" }));
  expect(screen.queryByRole("region", { name: "Queued Agent messages" })).toBeNull();
  await act(async () => { first.resolve({ ok: false, error: "unavailable" }); });
});

it("pauses a queued request when the selected environment changes", async () => {
  m.client.listEnvironments.mockResolvedValue({ ok: true, data: { environments: [{ id: "env-1", name: "Development", tier: "dev" }, { id: "env-2", name: "Production", tier: "prod" }] } });
  const first = deferred<any>(); m.client.sendAgentMessage.mockReturnValue(first.promise);
  render(createElement(AgentChatView)); await openWorkspaceContext(); await draft();
  await screen.findByRole("option", { name: "Production · prod" });
  const environment = screen.getByRole("combobox", { name: "Active deployment environment" });
  fireEvent.change(environment, { target: { value: "env-1" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Development-only follow-up" } });
  fireEvent.click(screen.getByRole("button", { name: "Queue message" }));
  fireEvent.change(environment, { target: { value: "env-2" } });
  await act(async () => { first.resolve({ ok: true, data: { reply: "Done", proposal: null, usage: { decisionSteps: 1, inputTokens: 1, outputTokens: 1, totalTokens: 2 } } }); });
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Request configuration changed/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Resume queue" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(environment, { target: { value: "env-1" } });
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
  expect((screen.getByRole("button", { name: "Resume queue" }) as HTMLButtonElement).disabled).toBe(false);
});

it("searches saved conversation titles and retains separate drafts while switching through history", async () => {
  const second = { ...summary, id: "conversation-2", title: "Release review" };
  m.client.listAgentConversations.mockResolvedValue({ ok: true, data: { conversations: [summary, second] } });
  m.client.getAgentConversation.mockImplementation(async id => ({ ok: true, data: { ...(id === second.id ? second : summary), turns: [], actions: [] } }));
  render(createElement(AgentChatView)); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Search chats" }));
  const history = within(screen.getByRole("region", { name: "Conversation history" }));
  fireEvent.change(history.getByRole("searchbox", { name: "Search conversations" }), { target: { value: "release" } });
  expect(history.queryByRole("button", { name: /Saved chat/ })).toBeNull();
  fireEvent.click(history.getByRole("button", { name: /Release review/ }));
  await waitFor(() => expect((screen.getByRole("combobox", { name: "Agent conversation" }) as HTMLSelectElement).value).toBe(second.id));
  fireEvent.change(screen.getByRole("textbox", {name:"Agent request"}), { target: { value: "Second conversation draft" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Agent conversation" }), { target: { value: summary.id } });
  await waitFor(() => expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request"));
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("retains a blocked request for explicit draft restoration and opens the correct settings",async()=>{
 const settings=vi.fn();m.client.sendAgentMessage.mockResolvedValue({ok:true,data:{reply:"Model not allowed",proposal:null,usage:null,issue:"workspace_ai_model_not_allowed"}});
 render(createElement(AgentChatView,{onOpenSettings:settings}));await draft();fireEvent.click(screen.getByRole("button",{name:"Send"}));
 fireEvent.click(await screen.findByRole("button",{name:"Restore request draft"}));
 expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
 fireEvent.click(screen.getByRole("button",{name:"Review model settings"}));expect(settings).toHaveBeenCalledWith("models");
 expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
});
describe("when a step stops for credit",()=>{
 const pack={sku:"ai_credits_10",priceCents:1000,creditCents:1000,bonusCents:0};
 const usage=(addOnCents:number,canManageBilling=true)=>({ok:true,data:{periodMonth:"2026-12",aiInvocationCount:3,aiInputTokens:1,aiOutputTokens:1,aiCostCents:0,
  billingSnapshot:{version:1,plan:{available:false},canManageBilling,allowance:{available:true,baseCents:0,addOnCents,poolCents:addOnCents,usedCents:0,heldCents:0,includedRemainingCents:addOnCents ? addOnCents : 0,overagePolicy:"block"}},
  statement:{ai:null,savingsCents:0,paidServices:null,credit:{open:true,packs:[pack]}}}});
 const outOfCredit={ok:true,data:{reply:"Out of credit",proposal:null,usage:null,issue:"workspace_ai_credit_pool_exhausted"}};
 it("shows a calm offer instead of a failure, pays on Stripe and continues the same request once",async()=>{
  m.client.sendAgentMessage.mockResolvedValueOnce(outOfCredit);
  m.client.usageSummary.mockResolvedValueOnce(usage(0)).mockResolvedValue(usage(1000));
  m.client.creditCheckout.mockResolvedValue({ok:true,data:{url:"https://checkout.stripe.com/c/pay/fixture"}});
  m.shellOpen.mockResolvedValue(undefined);
  render(createElement(AgentChatView));await draft();fireEvent.click(screen.getByRole("button",{name:"Send"}));
  const card=await screen.findByTestId("agent-credit-stop");
  expect(screen.queryByText("Request needs attention")).toBeNull();
  expect(card.textContent).toContain("nothing was charged");
  fireEvent.click(await within(card).findByRole("button",{name:"Add $10 of credit"}));
  await waitFor(()=>expect(m.shellOpen).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/fixture"));
  fireEvent.click(await within(card).findByRole("button",{name:"I've paid, check now"}));
  fireEvent.click(await within(card).findByRole("button",{name:"Continue where I stopped"}));
  await waitFor(()=>expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(2));
  expect(m.client.sendAgentMessage.mock.calls[1][1]).toBe("Keep this unsent request");
 });
 it("tells a member who can add credit and keeps the request",async()=>{
  m.client.sendAgentMessage.mockResolvedValueOnce(outOfCredit);
  m.client.usageSummary.mockResolvedValue(usage(0,false));
  render(createElement(AgentChatView));await draft();fireEvent.click(screen.getByRole("button",{name:"Send"}));
  const card=await screen.findByTestId("agent-credit-stop");
  await within(card).findByText(/owner or admin can add credit/);
  expect(within(card).queryByRole("button",{name:/of credit$/})).toBeNull();
  fireEvent.click(within(card).getByRole("button",{name:"Edit the request"}));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.creditCheckout).not.toHaveBeenCalled();expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
 });
});
it("does not pull a reader down during streaming and offers explicit jump to latest",async()=>{
 const pending=deferred<unknown>();m.client.sendAgentMessage.mockReturnValue(pending.promise);
 render(createElement(AgentChatView));await draft();
 const transcript=screen.getByRole("region",{name:"Agent conversation messages"});
 Object.defineProperties(transcript,{scrollHeight:{configurable:true,value:2000},clientHeight:{configurable:true,value:400},scrollTop:{configurable:true,value:200,writable:true}});
 fireEvent.scroll(transcript);
 const scroll=vi.fn();transcript.scrollTo=scroll;
 fireEvent.click(screen.getByRole("button",{name:"Send"}));
 await screen.findByRole("button",{name:"Jump to latest"});
 expect(scroll).not.toHaveBeenCalled();fireEvent.click(screen.getByRole("button",{name:"Jump to latest"}));expect(scroll).toHaveBeenCalled();
 await act(async()=>pending.resolve({ok:true,data:{reply:"Done",proposal:null,usage:null}}));
});
it("keeps the editor and Agent drafts mounted across split workspace and Settings",async()=>{
 m.client.hasAuth.mockReturnValue(true);m.client.verifyCurrentCredential.mockResolvedValue({ok:true,data:{kind:"desktop_session",organizationId:"fixture-workspace",role:"owner",capabilities:[],access:{allowed:true,code:"active",title:"Active",message:"Fixture",billingStatus:"no_plan",planTier:"trial"}}});
 m.invoke.mockImplementation(async(command:string)=>{
  if(command==="default_repos_directory")return "/owned";if(command==="list_local_repositories")return ["/owned/A"];
  if(command==="repository_status")return {rootPath:"/owned/A",repositoryFullName:"fixture/repository",branch:"feature",ahead:0,behind:0,changedFiles:[]};
  if(command==="list_repository_files")return ["main.ts"];if(command==="detect_repository_checks"||command==="list_repository_worktrees")return [];
  if(command==="read_repository_file")return "Saved file";throw Error("unexpected fixture command");
 });
 render(createElement(App)); fireEvent.click(await screen.findByRole("button", {name: "Work with the Agent"}));await draft();fireEvent.click(screen.getByLabelText("Workspace access: active"));fireEvent.click(screen.getByRole("button",{name:"Editor & Agent"}));
 fireEvent.click(screen.getByLabelText("Workspace access: active"));expect(screen.getByRole("button",{name:"Single pane"}).getAttribute("aria-pressed")).toBe("true");
 fireEvent.click(screen.getByLabelText("Workspace access: active"));
 fireEvent.click(await screen.findByRole("button",{name:"main.ts"}));fireEvent.change(await screen.findByRole("textbox",{name:"Editing main.ts"}),{target:{value:"Editor draft"}});
 expect((screen.getByRole("textbox",{name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
 fireEvent.click(screen.getByRole("button",{name:"Settings"}));await screen.findByRole("button",{name:"Back to workspace"});fireEvent.click(screen.getByRole("button",{name:"Back to workspace"}));
 expect((screen.getByRole("textbox",{name:"Editing main.ts"}) as HTMLTextAreaElement).value).toBe("Editor draft");
 fireEvent.click(screen.getByLabelText("Workspace access: active"));fireEvent.click(screen.getByRole("button",{name:"Single pane"}));
 expect((screen.getByRole("textbox",{name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
 expect(m.invoke.mock.calls.filter(([command])=>command==="read_repository_file")).toHaveLength(1);expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("loads older chats without changing the selected conversation or its unsent draft",async()=>{
  const older={...summary,id:"older-chat",title:"Older investigation"};
  m.client.listAgentConversations.mockResolvedValueOnce({ok:true,data:{conversations:[summary],nextCursor:"page-two"}}).mockResolvedValueOnce({ok:true,data:{conversations:[older],nextCursor:null}});
  render(createElement(AgentChatView));await draft();fireEvent.click(screen.getByRole("button",{name:"Search chats"}));
  fireEvent.click(screen.getByRole("button",{name:"Load older chats"}));
  await screen.findByRole("button",{name:"Older investigation"});
  expect(m.client.listAgentConversations).toHaveBeenLastCalledWith({cursor:"page-two"});
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.getAgentConversation).toHaveBeenCalledTimes(1);
});
it("searches all saved titles only on request and ignores a response for an edited query",async()=>{
  const pending=deferred<unknown>();m.client.listAgentConversations.mockResolvedValueOnce({ok:true,data:{conversations:[summary]}}).mockReturnValueOnce(pending.promise);
  render(createElement(AgentChatView));await draft();fireEvent.click(screen.getByRole("button",{name:"Search chats"}));
  fireEvent.change(screen.getByRole("searchbox",{name:"Search conversations"}),{target:{value:"Airflow"}});
  expect(m.client.listAgentConversations).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button",{name:"Search all chats"}));
  expect(m.client.listAgentConversations).toHaveBeenLastCalledWith({query:"Airflow"});
  fireEvent.change(screen.getByRole("searchbox",{name:"Search conversations"}),{target:{value:"release"}});
  await act(async()=>{pending.resolve({ok:true,data:{conversations:[{...summary,id:"old-query",title:"Airflow old result"}],nextCursor:null}});});
  expect(screen.queryByRole("button",{name:"Airflow old result"})).toBeNull();
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
});
it("shows a bounded retryable history error without replacing current chat",async()=>{
  m.client.listAgentConversations.mockResolvedValueOnce({ok:true,data:{conversations:[summary],nextCursor:"page-two"}}).mockRejectedValueOnce(new Error("private transport detail"));
  render(createElement(AgentChatView));await draft();fireEvent.click(screen.getByRole("button",{name:"Search chats"}));fireEvent.click(screen.getByRole("button",{name:"Load older chats"}));
  await screen.findByText("Saved chats could not be loaded. Try again.");
  expect(screen.queryByText("private transport detail")).toBeNull();expect(screen.getByRole("button",{name:"Load older chats"})).toBeTruthy();
});

it("shows where a search found the words inside a chat",async()=>{
  const found={...summary,id:"found-chat",title:"Release prep",match:{role:"assistant",excerpt:"…the Airflow DAG import timed out…"}};
  m.client.listAgentConversations.mockResolvedValueOnce({ok:true,data:{conversations:[summary]}}).mockResolvedValueOnce({ok:true,data:{conversations:[found],nextCursor:null,historyQueryVersion:1,searchesMessages:true}});
  render(createElement(AgentChatView));await draft();fireEvent.click(screen.getByRole("button",{name:"Search chats"}));
  fireEvent.change(screen.getByRole("searchbox",{name:"Search conversations"}),{target:{value:"Airflow"}});
  fireEvent.keyDown(screen.getByRole("searchbox",{name:"Search conversations"}),{key:"Enter"});
  await screen.findByText(/Chats that mention “Airflow” in the title or a message/);
  expect(screen.getByRole("button",{name:/Release prep.*V19: …the Airflow DAG import timed out…/})).toBeTruthy();
});
it("opens a server title match and restores the first chat draft when returning",async()=>{
  const match={...summary,id:"older-chat",title:"Airflow from last month"};
  m.client.listAgentConversations.mockResolvedValueOnce({ok:true,data:{conversations:[summary]}}).mockResolvedValueOnce({ok:true,data:{conversations:[match],nextCursor:null,historyQueryVersion:1}});
  m.client.getAgentConversation.mockImplementation(async id=>({ok:true,data:{...(id===match.id?match:summary),turns:[],actions:[]}}));
  render(createElement(AgentChatView));await draft();fireEvent.click(screen.getByRole("button",{name:"Search chats"}));fireEvent.change(screen.getByRole("searchbox",{name:"Search conversations"}),{target:{value:"Airflow"}});fireEvent.click(screen.getByRole("button",{name:"Search all chats"}));
  fireEvent.click(await screen.findByRole("button",{name:match.title}));
  await waitFor(()=>expect((screen.getByRole("combobox",{name:"Agent conversation"}) as HTMLSelectElement).value).toBe(match.id));
  fireEvent.change(screen.getByRole("combobox",{name:"Agent conversation"}),{target:{value:summary.id}});
  await waitFor(()=>expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request"));expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("does not label an old service's unfiltered response as saved title matches",async()=>{
  m.client.listAgentConversations.mockResolvedValue({ok:true,data:{conversations:[summary]}});
  render(createElement(AgentChatView));await draft();fireEvent.click(screen.getByRole("button",{name:"Search chats"}));fireEvent.change(screen.getByRole("searchbox",{name:"Search conversations"}),{target:{value:"Airflow"}});fireEvent.click(screen.getByRole("button",{name:"Search all chats"}));
  await screen.findByText(/This service needs an update/);expect(screen.queryByText(/Saved title matches for/)).toBeNull();
});
it("restores the chosen Inspect mode after remount without carrying it into another workspace",async()=>{
 Object.assign(m.client.config,{apiBase:"https://visionxixlabs.com"});const identity={organizationId:"mode-workspace-one"} as never;
 const view=render(createElement(AgentChatView,{identity}));await screen.findByRole("option",{name:"Fixture model"});chooseMode("Inspect");view.unmount();
 const reopened=render(createElement(AgentChatView,{identity}));await screen.findByRole("option",{name:"Fixture model"});expect(screen.getByRole("button",{name:"Mode: Inspect"})).toBeTruthy();
 reopened.rerender(createElement(AgentChatView,{identity:{organizationId:"mode-workspace-two"} as never}));await screen.findByRole("option",{name:"Fixture model"});expect(screen.getByRole("button",{name:"Mode: Build"})).toBeTruthy();expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("does not carry a saved mode to another API origin or accept a malformed stored mode",async()=>{
 Object.assign(m.client.config,{apiBase:"https://visionxixlabs.com"});const identity={organizationId:"mode-workspace"} as never;
 const view=render(createElement(AgentChatView,{identity}));await screen.findByRole("option",{name:"Fixture model"});chooseMode("Inspect");
 m.client.config={apiBase:"https://other.invalid"} as typeof m.client.config;view.rerender(createElement(AgentChatView,{identity}));await screen.findByRole("option",{name:"Fixture model"});expect(screen.getByRole("button",{name:"Mode: Build"})).toBeTruthy();view.unmount();
 const key=Object.keys(window.localStorage).find(key=>key.startsWith("axiom.workspace.operation-mode.v1:")&&key.includes("other.invalid"))!;expect(key).toBeTruthy();window.localStorage.setItem(key,"unrecognized-mode");render(createElement(AgentChatView,{identity}));await screen.findByRole("option",{name:"Fixture model"});expect(screen.getByRole("button",{name:"Mode: Build"})).toBeTruthy();expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

async function openAgentConfiguration() {
 const control = await screen.findByRole("button", { name: /Agent configuration ·/ });
 if (control.getAttribute("aria-expanded") === "false") fireEvent.click(control);
}

async function openWorkspaceContext() {
  const control = await screen.findByRole("button", { name: /^Workspace context/ });
  if (control.getAttribute("aria-expanded") !== "true") fireEvent.click(control);
}
it("unblocks the composer after cancelling an own proposal without a model call",async()=>{
 m.client.getAgentConversation.mockResolvedValue({ok:true,data:{...summary,turns:[],actions:[{id:"own-proposal",status:"proposed",toolName:"create_github_branch",riskLevel:"medium",requiresIndependentReviewer:true,argsJson:{repositoryFullName:"fixture/repository",baseBranch:"main",newBranchName:"scratch"}}]}});
 m.client.rejectAgentAction.mockResolvedValue({ok:true,data:{status:"rejected"}});
 render(createElement(AgentChatView));
 const cancel=await screen.findByRole("button",{name:"Cancel proposal"});
 expect((screen.getByRole("button",{name:"Record approval"})as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(cancel);await screen.findByText(/Create a branch — rejected/);
 fireEvent.change(screen.getByRole("textbox",{name:"Agent request"}),{target:{value:"Unsent next request"}});
 await waitFor(()=>expect((screen.getByRole("button",{name:"Send"})as HTMLButtonElement).disabled).toBe(false));
 expect(m.client.rejectAgentAction).toHaveBeenCalledWith("own-proposal");
 expect(m.client.approveAgentAction).not.toHaveBeenCalled();expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("retains an approved but budget-blocked model and draft until the user explicitly selects another approved model", async () => {
  const blocked = { id: "spacexai/grok-4.20-multi-agent", label: "Grok 4.20 Multi-Agent", tier: "standard" };
  m.client.aiProviderStatus.mockResolvedValue({ ok: true, data: { ...ready.data,
    providers: [{ provider: "vercel_gateway", models: [blocked, ...ready.data.providers[0].models] }],
    policy: { ...ready.data.policy, modelSelections: { vercel_gateway: blocked.id }, gatewaySelection: {
      version: 1, defaultModelId: blocked.id, approvedModelIds: [blocked.id, "fixture/model"],
    } },
  } });
  render(createElement(AgentChatView)); await draft();
  await screen.findByText(/This model is unavailable because its output budget cannot be enforced/);
  const selector = screen.getByRole("combobox", { name: "Agent model" }) as HTMLSelectElement;
  expect(selector.disabled).toBe(false);
  expect(selector.value).toBe(JSON.stringify(["vercel_gateway", blocked.id]));
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.keyDown(screen.getByRole("textbox", {name:"Agent request"}), { key: "Enter" });
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  fireEvent.change(selector, { target: { value: JSON.stringify(["vercel_gateway", "fixture/model"]) } });
  expect(screen.queryByText(/This model is unavailable because its output budget cannot be enforced/)).toBeNull();
  expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("refreshes a web-reviewed pending action on focus without executing or sending again", async () => {
  const proposal = { id: "external-review", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [proposal] } });
  render(createElement(AgentChatView)); await screen.findByRole("button", { name: "Record approval" });
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [{ id: "external-result", role: "tool_result", actionProposalId: proposal.id, content: "External reviewer executed this branch change." }], actions: [{ ...proposal, status: "executed" }] } });
  fireEvent(window, new Event("focus"));
  await screen.findByText("External reviewer executed this branch change.");
  expect(screen.queryByRole("button", { name: "Record approval" })).toBeNull();
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).disabled).toBe(false);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled(); expect(m.client.approveAgentAction).not.toHaveBeenCalled();
});

it("observes focus immediately when a pending approval first enters the document", async () => {
  const proposal = { id: "mount-focus", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
  m.client.getAgentConversation.mockResolvedValueOnce({ ok: true, data: { ...summary, turns: [], actions: [proposal] } });
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [{ id: "mount-result", role: "tool_result", content: "Independent execution observed on initial focus." }], actions: [{ ...proposal, status: "executed" }] } });
  let focused = false;
  const observer = new MutationObserver(() => {
    if (!focused && screen.queryByRole("button", { name: "Record approval" })) {
      focused = true;
      fireEvent(window, new Event("focus"));
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  try {
    render(createElement(AgentChatView));
    await screen.findByText("Independent execution observed on initial focus.");
    expect(focused).toBe(true);
    expect(m.client.getAgentConversation).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Record approval" })).toBeNull();
    expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
    expect(m.client.approveAgentAction).not.toHaveBeenCalled();
    expect(m.client.rejectAgentAction).not.toHaveBeenCalled();
  } finally { observer.disconnect(); }
});

it("rechecks an external decision when focus returns during a stale pending read", async () => {
  const proposal = { id: "overlapping-focus", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
  const pending = { ok: true, data: { ...summary, turns: [], actions: [proposal] } };
  m.client.getAgentConversation.mockResolvedValue(pending);
  render(createElement(AgentChatView));
  await screen.findByRole("button", { name: "Record approval" });
  await act(async () => {});
  const stale = deferred<unknown>();
  m.client.getAgentConversation.mockReturnValueOnce(stale.promise);
  const before = m.client.getAgentConversation.mock.calls.length;
  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(m.client.getAgentConversation.mock.calls.length).toBe(before + 1));
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [{ id: "fresh-external-result", role: "tool_result", content: "Independent execution observed after overlapping focus." }], actions: [{ ...proposal, status: "executed" }] } });
  fireEvent(window, new Event("focus"));
  fireEvent(window, new Event("focus"));
  await act(async () => { stale.resolve(pending); });
  await screen.findByText("Independent execution observed after overlapping focus.");
  expect(m.client.getAgentConversation).toHaveBeenCalledTimes(before + 2);
  expect(screen.queryByRole("button", { name: "Record approval" })).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
  expect(m.client.rejectAgentAction).not.toHaveBeenCalled();
});

it("retains pending approval when a focus refresh cannot verify the conversation", async () => {
  const proposal = { id: "external-review", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [proposal] } });
  render(createElement(AgentChatView)); await screen.findByRole("button", { name: "Record approval" });
  const before = m.client.getAgentConversation.mock.calls.length;
  m.client.getAgentConversation.mockResolvedValue({ ok: false, error: "unavailable" });
  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(m.client.getAgentConversation.mock.calls.length).toBeGreaterThan(before));
  expect(screen.getByRole("button", { name: "Record approval" })).toBeTruthy();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("observes an external rejection by polling without requiring a focus event", async () => {
  const proposal = { id: "external-review", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [proposal] } });
  const interval = vi.spyOn(window, "setInterval");
  render(createElement(AgentChatView)); await screen.findByRole("button", { name: "Record approval" });
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [{ id: "external-rejection", role: "tool_result", content: "External reviewer rejected this proposal." }], actions: [{ ...proposal, status: "rejected" }] } });
  // The button renders before React is required to flush the polling effect.
  await waitFor(() => expect(typeof interval.mock.calls.find(([, delay]) => delay === 15_000)?.[0]).toBe("function"));
  const polling = interval.mock.calls.find(([, delay]) => delay === 15_000)![0];
  await act(async () => { (polling as () => void)(); });
  await screen.findByText("External reviewer rejected this proposal.");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled(); expect(m.client.rejectAgentAction).not.toHaveBeenCalled();
  interval.mockRestore();
});

it("ignores an external-decision read that finishes after the desktop credential changes", async () => {
  const proposal = { id: "external-review", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [proposal] } });
  const listening = vi.spyOn(window, "addEventListener");
  const view = render(createElement(AgentChatView)); await screen.findByRole("button", { name: "Record approval" });
  await waitFor(() => expect(listening.mock.calls.some(([event]) => event === "focus")).toBe(true));
  const old = deferred<unknown>(); m.client.getAgentConversation.mockReturnValueOnce(old.promise);
  const before = m.client.getAgentConversation.mock.calls.length;
  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(m.client.getAgentConversation.mock.calls.length).toBe(before + 1));
  m.client.config = { sessionToken: "replacement" }; view.rerender(createElement(AgentChatView));
  await act(async () => { old.resolve({ ok: true, data: { ...summary, turns: [{ id: "old-result", role: "tool_result", content: "Must not show an old workspace result." }], actions: [{ ...proposal, status: "executed" }] } }); });
  expect(screen.queryByText("Must not show an old workspace result.")).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  listening.mockRestore();
});

it("restores a recorded GitHub commit receipt without sending or approving again", async () => {
  const sha = "a".repeat(40);
  m.client.getAgentConversation.mockResolvedValue({ok:true,data:{...summary,turns:[],actions:[{id:"commit-receipt",toolName:"commit_github_files",riskLevel:"medium",status:"executed",argsJson:{repositoryFullName:"fixture/repository",branch:"feature",files:[{path:"a.ts"},{path:"b.ts"}]},resultJson:{sha,htmlUrl:`https://github.com/fixture/repository/commit/${sha}`,fileCount:2}}]}});
  render(createElement(AgentChatView));
  expect(await screen.findByRole("link",{name:"View recorded commit"})).toBeTruthy();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled(); expect(m.client.approveAgentAction).not.toHaveBeenCalled();
});

it("recovers a web-approved commit receipt on focus without a second execution", async () => {
  const sha="b".repeat(40);
  const proposal={id:"external-commit",status:"proposed",toolName:"commit_github_files",riskLevel:"medium",argsJson:{repositoryFullName:"fixture/repository",branch:"feature",files:[{path:"a.ts",content:"a"},{path:"b.ts",content:"b"}]}};
  m.client.getAgentConversation.mockResolvedValue({ok:true,data:{...summary,turns:[],actions:[proposal]}});
  render(createElement(AgentChatView)); await screen.findByRole("button",{name:"Record approval"});
  m.client.getAgentConversation.mockResolvedValue({ok:true,data:{...summary,turns:[],actions:[{...proposal,status:"executed",resultJson:{sha,htmlUrl:`https://github.com/fixture/repository/commit/${sha}`,fileCount:2}}]}});
  fireEvent(window,new Event("focus"));
  expect(await screen.findByRole("link",{name:"View recorded commit"})).toBeTruthy();
  expect(screen.queryByRole("button",{name:"Record approval"})).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();expect(m.client.approveAgentAction).not.toHaveBeenCalled();
  m.client.createAgentConversation.mockResolvedValue({ok:true,data:{...summary,id:"new-empty",turns:[],actions:[]}});
  fireEvent.click(screen.getByRole("button",{name:"New chat"}));
  await waitFor(()=>expect(screen.queryByRole("link",{name:"View recorded commit"})).toBeNull());
});

it("reconciles a second external decision after cancelling and replacing a proposal in the same conversation", async () => {
  const first = { id: "cancelled-first", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "first", _review: branchSource("main", "first") } };
  const second = { ...first, id: "reviewed-second", argsJson: { ...first.argsJson, newBranchName: "second", _review: branchSource("main", "second") } };
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [first] } });
  m.client.rejectAgentAction.mockResolvedValue({ ok: true, data: { status: "rejected" } });
  const interval = vi.spyOn(window, "setInterval");
  render(createElement(AgentChatView));
  fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
  await screen.findByText(/Create a branch — rejected/);
  m.client.sendAgentMessage.mockResolvedValue({ ok: true, data: { reply: "Replacement for review", proposal: second, usage: { steps: 1, inputTokens: 1, outputTokens: 1 } } });
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [{ ...first, status: "rejected" }, second] } });
  await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("Replacement for review");
  await waitFor(() => expect((screen.getByRole("button", { name: "Record approval" }) as HTMLButtonElement).disabled).toBe(false));
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [{ id: "second-result", role: "tool_result", content: "Second independent decision executed." }], actions: [{ ...first, status: "rejected" }, { ...second, status: "executed" }] } });
  const polling = interval.mock.calls.filter(([, delay]) => delay === 15_000).at(-1)?.[0];
  await act(async () => { (polling as () => void)(); });
  await screen.findByText("Second independent decision executed.");
  expect(screen.queryByRole("button", { name: "Record approval" })).toBeNull();
  expect(m.client.sendAgentMessage).toHaveBeenCalledOnce();
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
  expect(m.client.rejectAgentAction).toHaveBeenCalledOnce();
  interval.mockRestore();
});

it.each(["visible", "hidden"] as const)("immediately reconciles an external decision when returning from Settings with visibility %s without focus or a polling tick", async visibility => {
  const visibilitySpy = vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility);
  try {
  const proposal = { id: "reviewed-away", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [proposal] } });
  const view = render(createElement(AgentChatView, { active: true }));
  await screen.findByRole("button", { name: "Record approval" });
  view.rerender(createElement(AgentChatView, { active: false }));
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [{ id: "reviewed-away-result", role: "tool_result", content: "Independent reviewer decided while Settings was open." }], actions: [{ ...proposal, status: "rejected" }] } });
  view.rerender(createElement(AgentChatView, { active: true }));
  await screen.findByText("Independent reviewer decided while Settings was open.");
  expect(screen.queryByRole("button", { name: "Record approval" })).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  expect(m.client.approveAgentAction).not.toHaveBeenCalled();
  expect(m.client.rejectAgentAction).not.toHaveBeenCalled();
  } finally { visibilitySpy.mockRestore(); }
});

it("keeps background decision polling suppressed while the native document is hidden", async () => {
  const visibilitySpy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const interval = vi.spyOn(window, "setInterval");
  const clear = vi.spyOn(window, "clearInterval");
  try {
    const proposal = { id: "hidden-poll", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
    m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [proposal] } });
    const view = render(createElement(AgentChatView));
    await screen.findByRole("button", { name: "Record approval" });
    const index = interval.mock.calls.findIndex(([, delay]) => delay === 15_000);
    expect(index).toBeGreaterThanOrEqual(0);
    const poll = interval.mock.calls[index][0] as () => void;
    const timer = interval.mock.results[index].value;
    const reads = m.client.getAgentConversation.mock.calls.length;
    await act(async () => { poll?.(); fireEvent(window, new Event("focus")); });
    expect(m.client.getAgentConversation).toHaveBeenCalledTimes(reads);
    expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
    view.unmount();
    expect(clear).toHaveBeenCalledWith(timer);
  } finally { clear.mockRestore(); interval.mockRestore(); visibilitySpy.mockRestore(); }
});

it("manually refreshes an independently reviewed decision without another send or approval", async () => {
  const proposal = { id: "manual-refresh", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [proposal] } });
  render(createElement(AgentChatView));
  const refresh = await screen.findByRole("button", { name: "Refresh decision" });
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [{ id: "manual-result", role: "tool_result", content: "Independent decision read from service." }], actions: [{ ...proposal, status: "executed" }] } });
  fireEvent.click(refresh);
  await screen.findByText("Independent decision read from service.");
  expect(screen.queryByRole("button", { name: "Record approval" })).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled(); expect(m.client.approveAgentAction).not.toHaveBeenCalled(); expect(m.client.rejectAgentAction).not.toHaveBeenCalled();
});

it("keeps a pending decision and offers retry when manual refresh cannot verify it", async () => {
  const proposal = { id: "manual-unavailable", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [proposal] } });
  render(createElement(AgentChatView));
  const refresh = await screen.findByRole("button", { name: "Refresh decision" });
  m.client.getAgentConversation.mockResolvedValue({ ok: false, error: "unavailable" });
  fireEvent.click(refresh);
  await screen.findByText("The decision could not be verified. Try refreshing again.");
  expect(screen.getByRole("button", { name: "Record approval" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Refresh decision" }) as HTMLButtonElement).disabled).toBe(false);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled(); expect(m.client.approveAgentAction).not.toHaveBeenCalled();
});

it("coalesces manual decision reads and discards their result after credentials change", async () => {
  const proposal = { id: "manual-late", status: "proposed", toolName: "create_github_branch", riskLevel: "medium", argsJson: { repositoryFullName: "fixture/repository", baseBranch: "main", newBranchName: "change" } };
  m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: [], actions: [proposal] } });
  const view = render(createElement(AgentChatView));
  const refresh = await screen.findByRole("button", { name: "Refresh decision" });
  const before = m.client.getAgentConversation.mock.calls.length;
  const read = deferred<unknown>(); m.client.getAgentConversation.mockReturnValueOnce(read.promise);
  fireEvent.click(refresh);
  const checking = screen.getByRole("button", { name: "Checking decision…" }) as HTMLButtonElement;
  expect(checking.disabled).toBe(true); fireEvent.click(checking);
  expect(m.client.getAgentConversation.mock.calls.length).toBe(before + 1);
  m.client.config = { sessionToken: "new-context" }; view.rerender(createElement(AgentChatView));
  await act(async () => read.resolve({ ok: true, data: { ...summary, turns: [{ id: "late-manual", role: "tool_result", content: "Wrong-context decision must stay hidden." }], actions: [{ ...proposal, status: "executed" }] } }));
  expect(screen.queryByText("Wrong-context decision must stay hidden.")).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled(); expect(m.client.approveAgentAction).not.toHaveBeenCalled();
});

it("sends an explicit one-call bound and clamps it to the selected mode", async () => {
  render(createElement(AgentChatView)); await draft(); await openAgentConfiguration();
  fireEvent.change(screen.getByRole("combobox", { name: "Model-call limit" }), { target: { value: "4" } });
  chooseMode("Inspect");
  expect((screen.getByRole("combobox", { name: "Model-call limit" }) as HTMLSelectElement).value).toBe("2");
  fireEvent.change(screen.getByRole("combobox", { name: "Model-call limit" }), { target: { value: "1" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ maxDecisionSteps: 1, operationMode: "inspect" }), expect.anything(), expect.anything()));
});

it("does not insert skill shortcuts into the Agent composer after catalog loading", async () => {
  m.client.listAgentSkills.mockResolvedValue({ok: true, data: {skills: [{id: "safe-repository-change", status: "enabled"}]}});
  render(createElement(AgentChatView)); await draft();
  await waitFor(() => expect(m.client.listAgentSkills).toHaveBeenCalled());
  expect(screen.queryByText("Skill shortcuts")).toBeNull();
  expect(screen.queryByRole("button", {name: "/safe-repository-change"})).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("offers the unified welcome and enters the retained AI workspace without sending", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true}}});
  render(createElement(App));
  await screen.findByRole("heading", {name: /Good (morning|afternoon|evening)/});
  expect(screen.getByRole("button", {name: "Home"}).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("button", {name: "Agent"}).getAttribute("aria-current")).toBeNull();
  expect(screen.getByRole("button", {name: "Open batches"})).toBeTruthy();
  expect(screen.getByRole("button", {name: "Deploy a change"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button", {name: "Work with the Agent"}));
  await draft();
  fireEvent.click(screen.getByLabelText("Workspace access: active"));
  expect(screen.getByRole("button", {name: "Editor & Agent"}).getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(screen.getByRole("button", {name: "Editor & Agent"}));
  fireEvent.click(screen.getByLabelText("Workspace access: active"));
  expect(screen.getByRole("button", {name: "Single pane"}).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", {name: "Repositories"}));
  expect(screen.queryByRole("textbox", {name: "Agent request"})).toBeNull();
  expect(screen.getByRole("button", {name: "Repositories"}).getAttribute("aria-current")).toBe("page");
  fireEvent.click(screen.getByRole("button", {name: "Agent"}));
  expect(screen.getByRole("button", {name: "Agent"}).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("button", {name: "Home"}).getAttribute("aria-current")).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name: "V19 home"}));
  await screen.findByRole("heading", {name: /Good (morning|afternoon|evening)/});
  fireEvent.click(screen.getByRole("button", {name: "Work with the Agent"}));
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
});

it("enters real deployment intake from welcome and retains its unsent plan through home", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true}}});
  m.client.deploymentRequests.mockResolvedValue({ok: true, data: []});
  m.client.listDeploymentExecutions.mockResolvedValue({ok: true, data: {executions: []}});
  render(createElement(App));
  fireEvent.click(await screen.findByRole("button", {name: "Deploy a change"}));
  // Deploy a change opens Deployments; planning a release lives in Tickets → Change requests.
  expect((await screen.findAllByRole("heading", {name: "Deployments"})).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", {name: "Plan a release"})).toBeNull();
  expect(screen.queryByRole("button", {name: "Start from ticket"})).toBeNull();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});
it("enters real Airflow recovery and opens connection setup without connecting", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true}}});
  m.client.airflowConnection.mockResolvedValue({ok: true, data: {connected: false, status: "not_connected"}});
  m.client.listAirflowAutomations.mockResolvedValue({ok: true, data: {automations: [], executions: []}});
  render(createElement(App));
  fireEvent.click(await screen.findByRole("button", {name: "Open batches"}));
  await screen.findByRole("heading", {name: "Connect Airflow first"});
  fireEvent.click(screen.getByRole("button", {name: "Open connection setup"}));
  expect((await screen.findByRole("button", {name: "Validate & connect"}) as HTMLButtonElement).disabled).toBe(true);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("can enter Agent for the first time through a verified marketplace handoff from welcome", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true}}});
  m.client.listAgentSkills.mockResolvedValue({ok: true, data: {skills: [{id: "safe-repository-change", name: "Safe repository change", description: "Existing workflow", category: "GitHub", toolNames: ["read_github_file"], status: "enabled"}]}});
  render(createElement(App));
  await screen.findByRole("heading", {name: /Good (morning|afternoon|evening)/});
  fireEvent.click(screen.getByRole("button", {name: "Apps & Skills"}));
  fireEvent.click(await screen.findByRole("button", {name: "Use in Agent"}));
  await waitFor(() => expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("/safe-repository-change "));
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("keeps model checking inside the existing selector rather than inserting a composer panel", async () => {
  const pending = deferred<unknown>();
  m.client.aiProviderStatus.mockReturnValueOnce(pending.promise);
  render(createElement(AgentChatView)); await draft();
  const selector = screen.getByRole("combobox", {name: "Agent model"}) as HTMLSelectElement;
  expect(selector.disabled).toBe(true);
  expect(within(selector).getByRole("option", {name: "Checking workspace models…"})).toBeTruthy();
  expect(screen.queryByRole("button", {name: "Retry models"})).toBeNull();
  const width = selector.className;
  await act(async () => {pending.resolve(ready);});
  await screen.findByRole("option", {name: "Fixture model"});
  expect(screen.getByRole("combobox", {name: "Agent model"})).toBe(selector);
  expect(selector.className).toBe(width);
  expect((screen.getByRole("textbox", {name:"Agent request"}) as HTMLTextAreaElement).value).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("records approval as waiting without resuming the model and restores it after reopen", async () => {
 const proposed={id:"separate",status:"proposed",toolName:"create_github_branch",riskLevel:"medium",argsJson:{repositoryFullName:"fixture/repository",baseBranch:"main",newBranchName:"change",_review:branchSource("main","change")}};
 m.client.getAgentConversation.mockResolvedValue({ok:true,data:{...summary,turns:[],actions:[proposed]}});
 m.client.approveAgentAction.mockResolvedValue({ok:true,data:{id:"separate",status:"approved",errorMessage:null}});
 const view=render(createElement(AgentChatView));fireEvent.click(await screen.findByRole("button",{name:"Record approval"}));
 await screen.findByText("Approval recorded");expect(screen.queryByText(/failed: unknown error/)).toBeNull();expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
 view.unmount();m.client.getAgentConversation.mockResolvedValue({ok:true,data:{...summary,turns:[],actions:[{...proposed,status:"approved"}]}});render(createElement(AgentChatView));await screen.findByText("Approval recorded");expect(screen.getByRole("button",{name:"Check saved action outcome"})).toBeTruthy();expect(m.client.approveAgentAction).toHaveBeenCalledOnce();
});
it("observes review-only approval on focus without model continuation or an execute control",async()=>{
 const proposed={id:"external-separate",status:"proposed",toolName:"create_github_branch",riskLevel:"medium",argsJson:{repositoryFullName:"fixture/repository",baseBranch:"main",newBranchName:"change"}};
 m.client.getAgentConversation.mockResolvedValue({ok:true,data:{...summary,turns:[],actions:[proposed]}});render(createElement(AgentChatView));await screen.findByRole("button",{name:"Record approval"});
 m.client.getAgentConversation.mockResolvedValue({ok:true,data:{...summary,turns:[],actions:[{...proposed,status:"approved"}]}});fireEvent(window,new Event("focus"));
 await screen.findByText("Approval recorded");expect(screen.queryByRole("button",{name:"Record approval"})).toBeNull();expect(screen.queryByRole("button",{name:/execute approved/i})).toBeNull();expect(m.client.sendAgentMessage).not.toHaveBeenCalled();expect(m.client.approveAgentAction).not.toHaveBeenCalled();
});

it("retains each Home planning intent and sends Investigate straight to the Agent", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true}}});
  m.client.deploymentRequests.mockResolvedValue({ok: true, data: []});
  render(createElement(App));
  const request = await screen.findByRole("textbox", {name: "Planning request"});
  expect(screen.getByRole<HTMLButtonElement>("button", {name: "Create plan"}).disabled).toBe(true);
  fireEvent.change(request, {target: {value: "Ship the approved billing update"}});
  fireEvent.click(screen.getByRole("button", {name: "Investigate"}));
  expect((request as HTMLTextAreaElement).value).toBe("");
  fireEvent.change(request, {target: {value: "Check the staging timeout"}});
  fireEvent.click(screen.getByRole("button", {name: "Ship a change"}));
  expect((request as HTMLTextAreaElement).value).toBe("Ship the approved billing update");
  fireEvent.click(screen.getByRole("button", {name: "Investigate"}));
  expect((request as HTMLTextAreaElement).value).toBe("Check the staging timeout");
  fireEvent.click(screen.getByRole("button", {name: "Ask the Agent"}));
  await screen.findByRole<HTMLTextAreaElement>("textbox", {name: "Agent request"});
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalled());
  expect(m.client.sendAgentMessage.mock.calls[0][1]).toBe("Investigate the issue and distinguish verified findings from hypotheses.\n\nCheck the staging timeout");
  fireEvent.click(screen.getByRole("button", {name: "V19 home"}));
  fireEvent.click(screen.getByRole("button", {name: "Ship a change"}));
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", {name: "Planning request"}).value).toBe("Ship the approved billing update");
});

it("carries only explicitly selected workspace context into the unsent Home draft", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: ["workspace:read", "github:read"], access: {allowed: true}}});
  m.client.deploymentRequests.mockResolvedValue({ok: true, data: []});
  m.client.listEnvironments.mockResolvedValue({ok: true, data: {environments: [{id: "env-1", name: "Development", slug: "development", tier: "dev"}]}});
  render(createElement(App));
  const request = await screen.findByRole("textbox", {name: "Planning request"});
  // The owner setup checklist reads setup facts once; the planner itself loads nothing until a context is chosen.
  await screen.findByRole("heading", {name: "Get set up"});
  m.client.listGithubRepositories.mockClear(); m.client.listEnvironments.mockClear();
  expect(document.getElementById(request.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Builds the steps first. Nothing runs until you press a step or Run the plan.");
  fireEvent.click(screen.getByRole("button", {name: "Investigate"}));
  fireEvent.change(request, {target: {value: "Review the release"}});
  const repositoryButton = screen.getByRole("button", {name: /^Choose repository/});
  fireEvent.click(repositoryButton);
  const repositoryPanel = screen.getByRole("region", {name: "Repository planning context"});
  expect(document.activeElement).toBe(repositoryPanel);
  await screen.findByRole("option", {name: "fixture/repository"});
  expect(m.client.listEnvironments).not.toHaveBeenCalled();
  expect(screen.getByRole<HTMLSelectElement>("combobox", {name: "Repository"}).value).toBe("");
  fireEvent.change(screen.getByRole("combobox", {name: "Repository"}), {target: {value: "fixture/repository"}});
  expect(fireEvent.keyDown(screen.getByRole("combobox", {name: "Repository"}), {key: "Escape"})).toBe(true);
  fireEvent.keyDown(repositoryPanel, {key: "Escape"});
  expect(document.activeElement).toBe(repositoryButton);
  expect(repositoryButton.getAttribute("aria-expanded")).toBe("false");
  const environmentButton = screen.getByRole("button", {name: /^Choose environment/});
  fireEvent.click(environmentButton);
  const environmentPanel = screen.getByRole("region", {name: "Environment planning context"});
  expect(document.activeElement).toBe(environmentPanel);
  await screen.findByRole("option", {name: "Development · development"});
  fireEvent.change(screen.getByRole("combobox", {name: "Environment"}), {target: {value: "env-1"}});
  fireEvent.click(within(environmentPanel).getByRole("button", {name: "Done"}));
  expect(document.activeElement).toBe(environmentButton);
  expect(environmentButton.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByRole("button", {name: /^Choose repository/}).textContent).toContain("fixture/repository");
  expect(screen.getByRole("button", {name: /^Choose environment/}).textContent).toContain("Development");
  expect((request as HTMLTextAreaElement).value).toBe("Review the release");
  fireEvent.click(screen.getByRole("button", {name: "Ask the Agent"}));
  await screen.findByRole<HTMLTextAreaElement>("textbox", {name: "Agent request"});
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalled());
  expect(m.client.sendAgentMessage.mock.calls[0][1]).toBe('Investigate the issue and distinguish verified findings from hypotheses.\n\nWorkspace repository: "fixture/repository"\nWorkspace environment: "development"\n\nReview the release');
});

it("turns a Home goal into a plan of real steps without running any of them", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: ["workspace:read", "github:read"], access: {allowed: true}}});
  m.client.deploymentRequests.mockResolvedValue({ok: true, data: []});
  m.client.listEnvironments.mockResolvedValue({ok: true, data: {environments: [{id: "env-1", name: "Development", slug: "development", tier: "dev"}, {id: "env-2", name: "Production", slug: "production", tier: "production"}]}});
  render(createElement(App));
  const request = await screen.findByRole("textbox", {name: "Planning request"});
  fireEvent.change(request, {target: {value: "Ship the billing fix"}});
  fireEvent.click(screen.getByRole("button", {name: "Create plan"}));
  await waitFor(() => expect(document.getElementById(request.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Choose the environment for this plan, or name it in the goal."));
  fireEvent.change(request, {target: {value: "Ship the billing fix to prod from v2.1.0"}});
  fireEvent.click(screen.getByRole("button", {name: "Create plan"}));
  const plan = await screen.findByRole("region", {name: "Plan"});
  expect(within(plan).getByRole("heading").textContent).toBe("Ship the billing fix to prod from v2.1.0");
  expect(plan.textContent).toContain("Ship plan");
  expect(plan.textContent).toContain("fixture/repository");
  expect(plan.textContent).toContain("tag v2.1.0");
  expect(within(plan).getAllByRole("listitem").map(item => item.getAttribute("aria-label"))).toEqual([
    "Step 1: Record a change request, To do", "Step 2: Run deployment checks, To do", "Step 3: Get approval, To do",
    "Step 4: Deploy to Production, To do", "Step 5: Watch the deployment, To do", "Step 6: Hand off to the Agent, To do",
  ]);
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  fireEvent.click(within(plan).getByRole("button", {name: "Close plan"}));
  expect(screen.queryByRole("region", {name: "Plan"})).toBeNull();
});

it("loads the Home environment catalog without GitHub authority", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "operator", capabilities: ["workspace:read"], access: {allowed: true}}});
  m.client.deploymentRequests.mockResolvedValue({ok: true, data: []});
  m.client.listEnvironments.mockRejectedValue(new Error("fixture_outage"));
  render(createElement(App));
  fireEvent.click(await screen.findByRole("button", {name: /^Choose environment/}));
  await screen.findByRole("option", {name: "Environments unavailable"});
  expect(screen.queryByRole("combobox", {name: "Repository"})).toBeNull();
  expect(m.client.listGithubRepositories).not.toHaveBeenCalled();
});

it("keeps the existing Agent draft when a Home request arrives", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true}}});
  m.client.deploymentRequests.mockResolvedValue({ok: true, data: []});
  render(createElement(App));
  fireEvent.click(await screen.findByRole("button", {name: "Work with the Agent"}));
  await draft();
  fireEvent.click(screen.getByRole("button", {name: "V19 home"}));
  fireEvent.click(screen.getByRole("button", {name: "Ask V19"}));
  fireEvent.change(screen.getByRole("textbox", {name: "Planning request"}), {target: {value: "Describe staged release readiness"}});
  fireEvent.click(screen.getByRole("button", {name: "Ask the Agent"}));
  const agent = await screen.findByRole<HTMLTextAreaElement>("textbox", {name: "Agent request"});
  expect(agent.value).toBe("Keep this unsent request");
  expect(screen.getByText(/new request is ready once/)).toBeTruthy();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
  fireEvent.change(agent, {target: {value: ""}});
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalled());
  expect(m.client.sendAgentMessage.mock.calls[0][1]).toBe("Describe staged release readiness");
});

it("opens the selected Documentation stage as an unsent Agent draft", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true}}});
  m.client.deploymentRequests.mockResolvedValue({ok: true, data: []});
  render(createElement(App));
  fireEvent.click(await screen.findByRole("button", {name: "Documentation"}));
  fireEvent.click(screen.getByRole("button", {name: "Verify"}));
  fireEvent.click(screen.getByRole("button", {name: "Ask about this page"}));
  const request = await screen.findByRole<HTMLTextAreaElement>("textbox", {name: "Agent request"});
  await waitFor(() => expect(request.value).toContain("https://visionxixlabs.com/docs/getting-started#guide-stage-recover"));
  expect(request.value).toContain("Validate and recover");
  expect(request.value).toContain("Preserve failures and confirm rollback readiness");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("returns from a guide action to its exact button while preserving guide context", async () => {
  m.client.hasAuth.mockReturnValue(true);
  m.client.verifyCurrentCredential.mockResolvedValue({ok: true, data: {kind: "desktop_session", organizationId: "fixture-workspace", role: "owner", capabilities: [], access: {allowed: true}}});
  m.client.deploymentRequests.mockResolvedValue({ok: true, data: []});
  m.client.listDeploymentExecutions.mockResolvedValue({ok: true, data: {executions: []}});
  render(createElement(App));
  const documentation = await screen.findByRole("button", {name: "Documentation"});
  fireEvent.click(documentation);
  const search = screen.getByRole<HTMLInputElement>("searchbox", {name: "Search documentation"});
  fireEvent.change(search, {target: {value: "release"}});
  const verify = screen.getByRole("button", {name: "Verify"});
  fireEvent.click(verify);
  const review = screen.getByRole("button", {name: "Review deployment evidence"});
  review.focus();
  fireEvent.click(review);
  await screen.findByRole("heading", {name: "Deployments", level: 1});
  documentation.focus();
  fireEvent.click(documentation);

  expect(document.activeElement).toBe(review);
  expect(search.value).toBe("release");
  expect(verify.getAttribute("aria-current")).toBe("location");
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("keeps a plan-review entry read-only even when conversation history is empty", async () => {
  m.client.listAgentConversations.mockResolvedValue({ok: true, data: {conversations: []}});
  render(createElement(AgentChatView, {deferNewConversation: true}));
  await screen.findByRole("option", {name: "Fixture model"});
  expect(m.client.listAgentConversations).toHaveBeenCalled();
  expect(m.client.createAgentConversation).not.toHaveBeenCalled();
  expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
});

it("uses a recorded response timestamp and omits an invalid one", async () => {
  const recorded = "2026-10-20T10:14:00.000Z";
  m.client.getAgentConversation.mockResolvedValue({ok: true, data: {...summary, actions: [], turns: [
    {id: "valid-time", role: "assistant", content: "Dated response", createdAt: recorded},
    {id: "invalid-time", role: "assistant", content: "Undated response", createdAt: "unavailable"},
  ]}});
  render(createElement(AgentChatView));
  const content = await screen.findByText("Dated response");
  const time = content.closest('[role="group"]')?.querySelector("time");
  expect(time?.getAttribute("datetime")).toBe(recorded);
  expect(time?.textContent).toBe(new Date(recorded).toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"}));
  expect(time?.hasAttribute("aria-label")).toBe(false);
  expect(screen.getByText("Undated response").closest('[role="group"]')?.querySelector("time")).toBeNull();
});

it("keeps a Build-mode task going on its own when only the step budget ran out, up to the limit", async () => {
  const { AUTO_CONTINUE_INSTRUCTION, MAX_AUTO_CONTINUES } = await import("../../../desktop/src/views/AgentChatView");
  m.client.sendAgentMessage.mockResolvedValue({ ok: true, data: { reply: "I used this request's step budget.", proposal: null, usage: { decisionSteps: 12, inputTokens: 1, outputTokens: 1, totalTokens: 2 }, continuable: true } });
  render(createElement(AgentChatView)); await draft();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1 + MAX_AUTO_CONTINUES));
  expect(m.client.sendAgentMessage.mock.calls[0][1]).toBe("Keep this unsent request");
  expect(m.client.sendAgentMessage.mock.calls.slice(1).every(call => call[1] === AUTO_CONTINUE_INSTRUCTION)).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1 + MAX_AUTO_CONTINUES);
});
it("does not continue on its own outside Build mode", async () => {
  m.client.sendAgentMessage.mockResolvedValue({ ok: true, data: { reply: "Out of steps", proposal: null, usage: { decisionSteps: 4, inputTokens: 1, outputTokens: 1, totalTokens: 2 }, continuable: true } });
  render(createElement(AgentChatView)); await draft();
  chooseMode("Engineer");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("Out of steps");
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1);
});
describe("editing and retrying messages", () => {
  const savedTurns = [
    { id: "turn-u1", role: "user", content: "Add rate limits", createdAt: "2026-10-16T00:01:00Z" },
    { id: "turn-a1", role: "assistant", content: "Done on v19/limits.", createdAt: "2026-10-16T00:02:00Z" },
  ];
  beforeEach(() => {
    m.client.getAgentConversation.mockResolvedValue({ ok: true, data: { ...summary, turns: savedTurns, actions: [] } });
    m.client.forkAgentConversation.mockResolvedValue({ ok: true, data: { id: "conversation-2", title: "Saved chat (edited)", createdAt: "2026-10-16T00:03:00Z", forkedFrom: "conversation-1", copiedTurns: 0 } });
  });
  it("edits a sent message by branching the conversation before it and sending the new text", async () => {
    render(createElement(AgentChatView));
    await screen.findByText("Done on v19/limits.");
    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edited message" }), { target: { value: "Add rate limits to login only" } });
    fireEvent.click(screen.getByRole("button", { name: "Send edited message" }));
    await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1));
    expect(m.client.forkAgentConversation).toHaveBeenCalledWith("conversation-1", "turn-u1");
    expect(m.client.sendAgentMessage.mock.calls[0][0]).toBe("conversation-2");
    expect(m.client.sendAgentMessage.mock.calls[0][1]).toBe("Add rate limits to login only");
  });
  it("retries the latest response by resending the last message on a new branch", async () => {
    render(createElement(AgentChatView));
    await screen.findByText("Done on v19/limits.");
    fireEvent.click(screen.getByRole("button", { name: "Retry response" }));
    await waitFor(() => expect(m.client.sendAgentMessage).toHaveBeenCalledTimes(1));
    expect(m.client.forkAgentConversation).toHaveBeenCalledWith("conversation-1", "turn-u1");
    expect(m.client.sendAgentMessage.mock.calls[0].slice(0, 2)).toEqual(["conversation-2", "Add rate limits"]);
  });
  it("keeps the conversation when the branch cannot be made", async () => {
    m.client.forkAgentConversation.mockResolvedValue({ ok: false, error: "conversation_fork_unconfirmed" });
    render(createElement(AgentChatView));
    await screen.findByText("Done on v19/limits.");
    fireEvent.click(screen.getByRole("button", { name: "Retry response" }));
    await waitFor(() => expect(m.client.forkAgentConversation).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
    expect(screen.getByText("Done on v19/limits.")).toBeTruthy();
  });
});
describe("work timer", () => {
  it("formats the live timer and the Worked for summary", async () => {
    const { formatElapsed, workedForText } = await import("../../../desktop/src/views/AgentChatView");
    expect(formatElapsed(7)).toBe("0:07");
    expect(formatElapsed(102)).toBe("1:42");
    expect(workedForText(42, 5)).toBe("Worked for 42s · 5 steps");
    expect(workedForText(185, 1)).toBe("Worked for 3m 5s · 1 step");
    expect(workedForText(120, 0)).toBe("Worked for 2m");
  });
  it("shows Worked for on the answer it just finished", async () => {
    m.client.sendAgentMessage.mockResolvedValue({ ok: true, data: { reply: "All done", proposal: null, usage: { decisionSteps: 1, inputTokens: 1, outputTokens: 1, totalTokens: 2 } } });
    render(createElement(AgentChatView)); await draft();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("All done");
    expect(screen.getByText(/^Worked for \d+s$/)).toBeTruthy();
  });
});
describe("@-mentions in the composer", () => {
  it("offers repository files after @ and inserts the chosen path", async () => {
    m.client.listGithubFiles.mockResolvedValue({ ok: true, data: { files: [{ path: "src/app.ts", size: 10 }, { path: "src/lib/auth.ts", size: 10 }], truncated: false } });
    render(createElement(AgentChatView));
    await openWorkspaceContext();
    await waitFor(() => expect(m.client.listGithubFiles).toHaveBeenCalled());
    const box = screen.getByRole("textbox", { name: "Agent request" }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "explain @au", selectionStart: 11, selectionEnd: 11 } });
    const list = await screen.findByRole("listbox", { name: "Repository files" });
    expect(within(list).getAllByRole("option").map(option => option.textContent)).toEqual(["auth.tssrc/lib/auth.ts"]);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("explain @src/lib/auth.ts ");
    expect(m.client.sendAgentMessage).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox", { name: "Repository files" })).toBeNull();
  });
});
