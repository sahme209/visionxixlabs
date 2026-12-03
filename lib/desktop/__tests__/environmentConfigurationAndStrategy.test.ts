/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({ read: vi.fn(), set: vi.fn(), remove: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { environmentVariables: m.read, setEnvironmentVariable: m.set, removeEnvironmentVariable: m.remove } }));
import { EnvironmentConfigurationPanel } from "../../../desktop/src/components/EnvironmentConfigurationPanel";
import { RolloutStrategyHelper } from "../../../desktop/src/components/RolloutStrategyHelper";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const view = (over: Record<string, unknown> = {}) => ({
  variables: [
    { key: "API_URL", value: "https://prod.example.test", source: "environment", secretReference: null },
    { key: "DB_PASSWORD", value: "secret://aws-sm/prod/db#password", source: "workspace", secretReference: { provider: "aws-sm", providerName: "AWS Secrets Manager", path: "prod/db", field: "password", resolveCommand: "resolve prod/db" } },
  ],
  own: [{ key: "API_URL", version: 2 }], digest: "d", appliedSets: [], conflicts: [],
  lastDeployment: { digest: "old", at: "2026-12-01T00:00:00Z", changedSince: true }, canEdit: true, ...over,
});

describe("EnvironmentConfigurationPanel", () => {
  it("shows resolved values, secret references as references, and a changed-since-deploy note", async () => {
    m.read.mockResolvedValue({ ok: true, data: view() });
    render(createElement(EnvironmentConfigurationPanel, { environmentId: "env-1" }));
    expect(await screen.findByText(/AWS Secrets Manager: prod\/db/)).toBeTruthy();
    expect(screen.getByText("resolve prod/db")).toBeTruthy();
    expect(screen.queryByText("secret://aws-sm/prod/db#password")).toBeNull();
    expect(screen.getByText(/changed since the last deployment/)).toBeTruthy();
  });

  it("updates this environment's own value with its version, and removes it", async () => {
    m.read.mockResolvedValue({ ok: true, data: view() });
    m.set.mockResolvedValue({ ok: true, data: { key: "API_URL", version: 3 } });
    m.remove.mockResolvedValue({ ok: true, data: { removed: true } });
    render(createElement(EnvironmentConfigurationPanel, { environmentId: "env-1" }));
    await screen.findByText("API_URL");
    fireEvent.change(screen.getByLabelText("Variable name"), { target: { value: "API_URL" } });
    fireEvent.change(screen.getByLabelText("Value for this environment"), { target: { value: "https://new.example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(m.set).toHaveBeenCalledWith("env-1", { key: "API_URL", value: "https://new.example.test", expectedVersion: 2 }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith("env-1", { key: "API_URL", expectedVersion: 2 }));
  });

  it("is read-only for members who can't edit", async () => {
    m.read.mockResolvedValue({ ok: true, data: view({ canEdit: false }) });
    render(createElement(EnvironmentConfigurationPanel, { environmentId: "env-1" }));
    expect(await screen.findByText("Only owners and admins can change configuration.")).toBeTruthy();
    expect(screen.queryByLabelText("Variable name")).toBeNull();
  });
});

describe("RolloutStrategyHelper", () => {
  it("generates the chosen strategy's workflow and hands its filename to the workflow target", () => {
    const onUse = vi.fn();
    render(createElement(RolloutStrategyHelper, { onUseWorkflow: onUse }));
    fireEvent.click(screen.getByLabelText(/^CanaryRun the new image/));
    fireEvent.change(screen.getByLabelText("Kubernetes deployment name"), { target: { value: "web" } });
    fireEvent.change(screen.getByLabelText("Kubernetes container name"), { target: { value: "web" } });
    const file = screen.getByText(/Workflow file:/).textContent ?? "";
    expect(file).toMatch(/\.github\/workflows\/.+\.ya?ml/);
    expect(screen.getByText(/Canary/, { selector: "code" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use as workflow file" }));
    expect(onUse).toHaveBeenCalledWith(expect.stringMatching(/\.ya?ml$/));
  });

  it("explains invalid Kubernetes names instead of generating", () => {
    render(createElement(RolloutStrategyHelper, {}));
    fireEvent.change(screen.getByLabelText("Kubernetes deployment name"), { target: { value: "Web_App" } });
    fireEvent.change(screen.getByLabelText("Kubernetes container name"), { target: { value: "web" } });
    expect(screen.getByRole("alert").textContent).toMatch(/Kubernetes name/);
  });
});
