// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const client = vi.hoisted(() => ({ listAgentPlaybooks: vi.fn(), updateAgentPlaybook: vi.fn(), deleteAgentPlaybook: vi.fn(), saveAgentPlaybook: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: client }));

import { AgentPlaybooksSection } from "../../../desktop/src/components/AgentPlaybooks";

const playbook = { id: "p1", name: "Start a deploy", description: "", plan: { summary: "Start a deploy", steps: [
  { action: "open_view", view: "deployment-requests" },
  { action: "click", target: "deploy.new", note: "New deploy" },
  { action: "type", target: "deploy.title", text: "Release 2.14", note: "Type “Release 2.14” into “Title”" },
] } };
const recorder = { recording: false, steps: [], full: false, start: vi.fn(), stop: vi.fn(), reset: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  client.listAgentPlaybooks.mockResolvedValue({ ok: true, data: { playbooks: [playbook] } });
});
afterEach(cleanup);

describe("Editing a taught playbook", () => {
  it("renames, reorders, removes a step and turns typed text into a value asked for each run", async () => {
    const onChanged = vi.fn();
    client.updateAgentPlaybook.mockResolvedValue({ ok: true, data: { playbook } });
    render(createElement(AgentPlaybooksSection, { recorder, revision: 0, onRun: vi.fn(), onChanged: onChanged }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Start a deploy" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Release to staging" } });
    fireEvent.click(screen.getByRole("button", { name: "Move step 3 up" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove step 3" }));
    fireEvent.change(screen.getByLabelText("Text for step 2"), { target: { value: "Release {Version}" } });
    expect(screen.getByText(/This playbook asks for Version\./)).toBeTruthy();
    expect(screen.getByText("Type into “Title”")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(client.updateAgentPlaybook).toHaveBeenCalledWith("p1", { name: "Release to staging", description: "", steps: [
      { action: "open_view", view: "deployment-requests" },
      { action: "type", target: "deploy.title", text: "Release {Version}", note: "Type “Release {Version}” into “Title”" },
    ] });
  });

  it("keeps the edits open and explains when the server refuses them", async () => {
    client.updateAgentPlaybook.mockResolvedValue({ ok: false, error: "playbook_owner_required" });
    render(createElement(AgentPlaybooksSection, { recorder, revision: 0, onRun: vi.fn(), onChanged: vi.fn() }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Start a deploy" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Only the person who taught this playbook");
    expect(screen.getByRole("form", { name: "Edit Start a deploy" })).toBeTruthy();
  });

  it("will not save a playbook with every step removed, and Escape cancels", async () => {
    render(createElement(AgentPlaybooksSection, { recorder, revision: 0, onRun: vi.fn(), onChanged: vi.fn() }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Start a deploy" }));
    for (let index = 0; index < 3; index += 1) fireEvent.click(screen.getByRole("button", { name: "Remove step 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Keep at least one step");
    expect(client.updateAgentPlaybook).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Escape" });
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText("Start a deploy")).toBeTruthy();
  });

  it("shows which values a saved playbook asks for", async () => {
    client.listAgentPlaybooks.mockResolvedValue({ ok: true, data: { playbooks: [{ ...playbook, plan: { ...playbook.plan, steps: [{ action: "type", target: "deploy.title", text: "{Version} to {Environment}" }] } }] } });
    render(createElement(AgentPlaybooksSection, { recorder, revision: 0, onRun: vi.fn(), onChanged: vi.fn() }));
    expect(await screen.findByText("Asks for Version, Environment")).toBeTruthy();
  });
});

describe("Playbooks when the server can't list them", () => {
  it("says plainly that playbooks aren't on this server yet, never 'HTTP 404'", async () => {
    client.listAgentPlaybooks.mockResolvedValue({ ok: false, error: "HTTP 404" });
    render(createElement(AgentPlaybooksSection, { recorder, revision: 0, onRun: vi.fn(), onChanged: vi.fn() }));
    expect((await screen.findByRole("status")).textContent).toContain("aren't on your V19 server yet");
    expect(screen.queryByText(/HTTP 404/)).toBeNull();
    expect(screen.queryByText("No playbooks yet.")).toBeNull();
    expect((screen.getByRole("button", { name: "Teach a task" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers Try again after a failed load and reloads", async () => {
    client.listAgentPlaybooks.mockResolvedValueOnce({ ok: false, error: "HTTP 503" });
    render(createElement(AgentPlaybooksSection, { recorder, revision: 0, onRun: vi.fn(), onChanged: vi.fn() }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Playbooks couldn't be loaded");
    expect(alert.textContent).not.toContain("HTTP");
    expect(screen.queryByText("No playbooks yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Start a deploy")).toBeTruthy();
    expect(client.listAgentPlaybooks).toHaveBeenCalledTimes(2);
  });
});
