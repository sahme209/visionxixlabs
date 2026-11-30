/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const m = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", async (orig) => {
  const actual = await orig<typeof import("../../../desktop/src/lib/desktopClient")>();
  return { ...actual, desktopClient: Object.assign(Object.create(Object.getPrototypeOf(actual.desktopClient)), actual.desktopClient, { listServiceTargets: m.list, saveServiceTarget: m.save, removeServiceTarget: m.remove }) };
});
import { ServiceTargetsEditor } from "../../../desktop/src/views/SettingsView";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const target = { id: "st1", repositoryFullName: "acme/checkout", roleArn: "arn:aws:iam::123456789012:role/v19", region: "us-east-1", ecsCluster: "prod", ecsService: "checkout", containerName: "app", imageRepository: "ghcr.io/acme/checkout" };

describe("ServiceTargetsEditor", () => {
  it("lists targets, saves a new one and removes one", async () => {
    m.list.mockResolvedValue({ ok: true, data: { targets: [target] } });
    m.save.mockResolvedValue({ ok: true, data: target });
    m.remove.mockResolvedValue({ ok: true, data: null });
    const onChanged = vi.fn();
    render(createElement(ServiceTargetsEditor, { environmentId: "e1", repositories: ["acme/checkout"], onChanged }));
    expect(await screen.findByText(/prod\/checkout · container app/)).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save service target" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const values: Record<string, string> = { Repository: "acme/cart", "Role ARN": target.roleArn, Region: "us-east-1", Cluster: "prod", Service: "cart", Container: "app", "Image repository": "ghcr.io/acme/cart" };
    for (const [label, value] of Object.entries(values)) fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(save);
    await waitFor(() => expect(m.save).toHaveBeenCalledWith({ environmentId: "e1", repositoryFullName: "acme/cart", roleArn: target.roleArn, region: "us-east-1", ecsCluster: "prod", ecsService: "cart", containerName: "app", imageRepository: "ghcr.io/acme/cart" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith("e1", "acme/checkout"));
  });
  it("shows a readable validation error", async () => {
    m.list.mockResolvedValue({ ok: true, data: { targets: [] } });
    m.save.mockResolvedValue({ ok: false, error: "image_repository_invalid" });
    render(createElement(ServiceTargetsEditor, { environmentId: "e1", repositories: [], onChanged: vi.fn() }));
    expect(await screen.findByText(/No service targets/)).toBeTruthy();
    for (const label of ["Repository", "Role ARN", "Region", "Cluster", "Service", "Container", "Image repository"]) fireEvent.change(screen.getByLabelText(label), { target: { value: "x/y" } });
    fireEvent.click(screen.getByRole("button", { name: "Save service target" }));
    expect(await screen.findByText(/without a tag or digest/)).toBeTruthy();
  });
});
