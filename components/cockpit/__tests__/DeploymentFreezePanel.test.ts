// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DeploymentFreezePanel } from "../DeploymentFreezePanel";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const envs = [{ id: "p1", name: "Prod", tier: "prod" }, { id: "d1", name: "Dev", tier: "dev" }];
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
/** The auto-freeze toggle and the Agent helper have their own endpoints; route it apart so the freeze mocks keep their order. */
type FetchMock = (url: string, init?: RequestInit) => Promise<Response>;
const defaultAuto: FetchMock = async () => json({ ok: true, data: { enabled: false, canEdit: true, severities: ["p1"], maxHours: 12, scope: "production" } });
const route = (f: FetchMock, auto: FetchMock = defaultAuto) =>
  vi.fn((url: string, init?: RequestInit) => (String(url).endsWith("/freeze/auto") ? auto(url, init) : String(url).includes("/setup-assist") ? Promise.resolve(json({ ok: true, data: { available: false, reason: "ai_off", example: "" } })) : String(url).includes("/incident-webhooks") ? Promise.resolve(json({ ok: true, data: { endpoints: [] } })) : f(url, init)));
describe("DeploymentFreezePanel", () => {
  it("freezes production with a reason and shows the active freeze", async () => {
    const until = "2026-11-27T16:00:00Z";
    const f = vi.fn().mockResolvedValueOnce(json({ ok: true, data: { canEdit: true, environments: envs, freezes: [], unreadable: [] } }))
      .mockResolvedValueOnce(json({ ok: true, data: { environments: ["Prod"], skipped: [] } }))
      .mockResolvedValueOnce(json({ ok: true, data: { canEdit: true, environments: envs, freezes: [{ reason: "Incident 42", until, environments: ["Prod"] }], unreadable: [] } }));
    vi.stubGlobal("fetch", route(f as unknown as FetchMock));
    render(createElement(DeploymentFreezePanel));
    expect(await screen.findByText("No environment is frozen right now.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Incident 42" } });
    fireEvent.click(screen.getByRole("button", { name: "Freeze deployments" }));
    expect(await screen.findByText("Frozen: Prod.")).toBeTruthy();
    expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({ action: "start", scope: "production", hours: 4, reason: "Incident 42" });
    expect(await screen.findByRole("button", { name: "End freeze now" })).toBeTruthy();
  });
  it("ends a freeze early by its reason", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ ok: true, data: { canEdit: true, environments: envs, freezes: [{ reason: "Incident 42", until: "2026-11-27T16:00:00Z", environments: ["Prod"] }], unreadable: [] } }))
      .mockResolvedValueOnce(json({ ok: true, data: { environments: ["Prod"], skipped: [] } }))
      .mockResolvedValueOnce(json({ ok: true, data: { canEdit: true, environments: envs, freezes: [], unreadable: [] } }));
    vi.stubGlobal("fetch", route(f as unknown as FetchMock));
    render(createElement(DeploymentFreezePanel));
    fireEvent.click(await screen.findByRole("button", { name: "End freeze now" }));
    // A fresh reason is required, the same rule as the desktop app: repeating the freeze's reason is refused.
    const why = screen.getByLabelText(/Why end this freeze early/);
    const confirm = screen.getByRole("button", { name: "End freeze now" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(why, { target: { value: "incident 42" } });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(why, { target: { value: "Incident 42 is resolved" } });
    fireEvent.click(confirm);
    expect(await screen.findByText(/Freeze ended for Prod/)).toBeTruthy();
    expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({ action: "end", reason: "Incident 42", why: "Incident 42 is resolved" });
  });
  it("shows members the freeze without controls, and says when status is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({ ok: true, data: { canEdit: false, environments: envs, freezes: [{ reason: "Holiday", until: "2026-12-30T00:00:00Z", environments: ["Prod"] }], unreadable: [] } })));
    render(createElement(DeploymentFreezePanel));
    expect(await screen.findByText(/Prod frozen: Holiday/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("down")));
    render(createElement(DeploymentFreezePanel));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
  it("turns incident auto-freeze on from the panel", async () => {
    const f = vi.fn().mockResolvedValue(json({ ok: true, data: { canEdit: true, environments: envs, freezes: [], unreadable: [] } }));
    const auto = vi.fn().mockResolvedValueOnce(json({ ok: true, data: { enabled: false, canEdit: true, severities: ["p1"], maxHours: 12, scope: "production" } }))
      .mockResolvedValueOnce(json({ ok: true, data: { enabled: true } }));
    vi.stubGlobal("fetch", route(f as unknown as FetchMock, auto as unknown as FetchMock));
    render(createElement(DeploymentFreezePanel));
    const box = await screen.findByRole("checkbox", { name: /Freeze production while a critical incident is open/ });
    fireEvent.click(box);
    expect(await screen.findByText(/A P1 incident from your connected PagerDuty or Opsgenie freezes production/)).toBeTruthy();
    expect(JSON.parse(auto.mock.calls[1][1].body)).toEqual({ enabled: true });
  });
});
