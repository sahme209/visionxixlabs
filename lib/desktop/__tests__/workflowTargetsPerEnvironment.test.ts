/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { desktopClient } from "../../../desktop/src/lib/desktopClient";
import { humanError } from "../../../desktop/src/lib/errorMessages";
import { WorkflowTargetsEditor } from "../../../desktop/src/views/SettingsView";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const others = [
  { id: "env-staging", name: "Live Staging" },
  { id: "env-prod", name: "Live Production" },
  { id: "env-other-team", name: "Another team's production" },
];

describe("WorkflowTargetsEditor copying to other environments", () => {
  it("copies only to the environments the person ticks, never to every environment", async () => {
    vi.spyOn(desktopClient, "listWorkflowTargets").mockResolvedValue({ ok: true, data: { targets: [] } } as never);
    const save = vi.spyOn(desktopClient, "saveWorkflowTarget").mockResolvedValue({ ok: true, data: {} } as never);
    render(createElement(WorkflowTargetsEditor, { environmentId: "env-dev", repositories: ["acme/app"], onChanged: vi.fn(), otherEnvironments: others }));

    expect((screen.getByRole("checkbox", { name: "Live Staging" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.change(screen.getByPlaceholderText("owner/repo"), { target: { value: "acme/app" } });
    fireEvent.change(screen.getByPlaceholderText("deploy.yml"), { target: { value: "deploy.yml" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Live Staging" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Live Production" }));
    fireEvent.click(screen.getByRole("button", { name: "Save workflow target" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    expect(save.mock.calls.map(([input]) => input.environmentId)).toEqual(["env-dev", "env-staging", "env-prod"]);
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "Live Staging" }) as HTMLInputElement).checked).toBe(false));
  });
});

describe("deploy readiness reasons", () => {
  it("explains GitHub connection problems instead of an unknown reason", () => {
    expect(humanError("github_not_connected", "fallback")).toMatch(/Connect the V19 GitHub App/);
    expect(humanError("github_token_unavailable", "fallback")).toMatch(/uninstalled or lost access/);
  });
});

describe("readiness blockers", () => {
  it("explains blocking deployment checks in plain words", () => {
    expect(humanError("deployment_checks_blocking", "fallback")).toMatch(/Blocking deployment checks haven't passed/);
  });
});
