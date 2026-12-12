/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const m = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), del: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { batchConnection: m.get, saveBatchConnection: m.save, disconnectBatchConnection: m.del } }));
import { BatchProviderConnections } from "../../../desktop/src/components/BatchProviderConnections";

beforeEach(() => {
  vi.resetAllMocks();
  m.get.mockImplementation(async (provider: string) => ({ ok: true, data: { provider, connected: false, status: "not_connected", authority: "observation_only" } }));
});
afterEach(cleanup);
const card = (name: string) => screen.getByRole("article", { name });

describe("Batch provider connections", () => {
  it("states the read-only default and shows all six schedulers", async () => {
    render(createElement(BatchProviderConnections));
    expect(screen.getByText(/read-only unless you allow run now, pause and resume/)).toBeTruthy();
    for (const name of ["Control-M", "Databricks Jobs", "Kubernetes CronJobs", "Prefect", "Dagster", "Argo Workflows"]) expect(card(name)).toBeTruthy();
    await vi.waitFor(() => expect(m.get).toHaveBeenCalledTimes(6), { timeout: 5000 });
  });

  it("asks for paging only when its box is ticked, and says so on the card", async () => {
    m.save.mockResolvedValue({ ok: true, data: { provider: "prefect", connected: true, status: "active", inventoryCount: 1, authority: "observation_only", pageOnFailure: true } });
    render(createElement(BatchProviderConnections));
    const c = within(card("Prefect"));
    fireEvent.change(c.getByLabelText("API URL"), { target: { value: "https://api.prefect.cloud/api" } });
    fireEvent.change(c.getByLabelText("API key"), { target: { value: "pk" } });
    fireEvent.click(c.getByRole("checkbox", { name: /^Page On-call when a job fails/ }));
    fireEvent.click(c.getByRole("button", { name: /^Connect / }));
    await c.findByText("Connected · read-only · pages On-call");
    expect(m.save).toHaveBeenCalledWith("prefect", { baseUrl: "https://api.prefect.cloud/api", token: "pk", allowActions: false, pageOnFailure: true });
  });
  it("sends allowActions and the optional Kubernetes CA only when given", async () => {
    m.save.mockResolvedValue({ ok: true, data: { provider: "kubernetes_cronjobs", connected: true, status: "active", inventoryCount: 2, authority: "governed_actions" } });
    render(createElement(BatchProviderConnections));
    const c = within(card("Kubernetes CronJobs"));
    fireEvent.change(c.getByLabelText("API server URL"), { target: { value: "https://k8s.example.com:6443" } });
    fireEvent.change(c.getByLabelText("Namespace"), { target: { value: "batch" } });
    fireEvent.change(c.getByLabelText("Service account token"), { target: { value: "t" } });
    fireEvent.change(c.getByLabelText(/Cluster CA certificate/), { target: { value: "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----" } });
    fireEvent.click(c.getByRole("checkbox", { name: /^Allow run now/ }));
    fireEvent.click(c.getByRole("button", { name: /^Connect / }));
    await c.findByText("Connected · actions allowed");
    expect(m.save).toHaveBeenCalledWith("kubernetes_cronjobs", { baseUrl: "https://k8s.example.com:6443", token: "t", namespace: "batch", ca: "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----", allowActions: true, pageOnFailure: false });
  });

  it("only enables connect for an https URL and a token, then clears the token", async () => {
    m.save.mockResolvedValue({ ok: true, data: { provider: "prefect", connected: true, status: "active", inventoryCount: 4, authority: "observation_only" } });
    render(createElement(BatchProviderConnections));
    const c = within(card("Prefect"));
    const button = c.getByRole("button", { name: /^Connect / }) as HTMLButtonElement;
    fireEvent.change(c.getByLabelText("API URL"), { target: { value: "http://insecure.example" } });
    fireEvent.change(c.getByLabelText("API key"), { target: { value: "pk_secret" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(c.getByLabelText("API URL"), { target: { value: "https://api.prefect.cloud/api" } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await c.findByText(/Connected\. 4 found/);
    expect(m.save).toHaveBeenCalledWith("prefect", { baseUrl: "https://api.prefect.cloud/api", token: "pk_secret", allowActions: false, pageOnFailure: false });
    expect((c.getByLabelText("API key") as HTMLInputElement).value).toBe("");
    expect(await c.findByText("Connected · read-only")).toBeTruthy();
  });

  it("requires a valid namespace for Argo Workflows", async () => {
    render(createElement(BatchProviderConnections));
    const c = within(card("Argo Workflows"));
    fireEvent.change(c.getByLabelText("Argo Server URL"), { target: { value: "https://argo.example.com" } });
    fireEvent.change(c.getByLabelText("Argo token"), { target: { value: "t" } });
    const button = c.getByRole("button", { name: /^Connect / }) as HTMLButtonElement;
    fireEvent.change(c.getByLabelText("Namespace"), { target: { value: "Bad_NS" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(c.getByLabelText("Namespace"), { target: { value: "batch" } });
    expect(button.disabled).toBe(false);
  });

  it("shows a server error code without claiming a connection", async () => {
    m.save.mockResolvedValue({ ok: false, error: "dagster_api_failed" });
    render(createElement(BatchProviderConnections));
    const c = within(card("Dagster"));
    fireEvent.change(c.getByLabelText("Deployment URL"), { target: { value: "https://acme.dagster.cloud/prod" } });
    fireEvent.change(c.getByLabelText("User token"), { target: { value: "t" } });
    fireEvent.click(c.getByRole("button", { name: /^Connect / }));
    await c.findByText("Could not connect. Check the URL, namespace and token, then try again.");
    expect(c.getByText("Not connected")).toBeTruthy();
  });
});
