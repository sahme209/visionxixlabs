import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ invoke: vi.fn(), stored: {} as Record<string, unknown> }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke, Channel: class {} }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({
    get: async (key: string) => native.stored[key],
    set: async (key: string, value: unknown) => { native.stored[key] = value; },
    save: async () => undefined,
  }),
}));

const unreachable = "The service could not be reached. Check your connection and try again.";
const ok = (body: unknown) => ({ status: 200, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); };

async function load() {
  const transport = await import("../../../desktop/src/lib/desktopTransport");
  const connectivity = await import("../../../desktop/src/lib/offline/connectivity");
  const cache = await import("../../../desktop/src/lib/offline/offlineReadCache");
  return { ...transport, ...connectivity, ...cache };
}

beforeEach(() => {
  vi.resetModules();
  native.invoke.mockReset();
  native.stored = {};
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {}, addEventListener: () => undefined });
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("offline reads", () => {
  it("answers a read from data saved earlier and says how old it is", async () => {
    const m = await load();
    m.setDesktopTransportCredential("synthetic-token-a");
    native.invoke.mockResolvedValueOnce(ok({ items: [1, 2] }));
    await m.desktopFetch("/api/desktop/deployments");
    await flush();
    native.invoke.mockRejectedValueOnce(unreachable);
    const response = await m.desktopFetch("/api/desktop/deployments");
    expect(await response.json()).toEqual({ items: [1, 2] });
    expect(response.headers.get(m.OFFLINE_SAVED_AT_HEADER)).toBeTruthy();
    expect(m.getConnectivity()).toMatchObject({ online: false, showingSavedDataFrom: expect.any(String) });
  });

  it("goes back online on the next answer from the service", async () => {
    const m = await load();
    m.setDesktopTransportCredential("synthetic-token-a");
    native.invoke.mockRejectedValueOnce(unreachable);
    await expect(m.desktopFetch("/api/desktop/tickets")).rejects.toBe(unreachable);
    expect(m.getConnectivity().online).toBe(false);
    native.invoke.mockResolvedValueOnce({ status: 503, body: "{}", headers: {} });
    await m.desktopFetch("/api/desktop/tickets");
    expect(m.getConnectivity()).toEqual({ online: true, reason: null, showingSavedDataFrom: null });
  });

  it("never shows one account's saved data to another account", async () => {
    const m = await load();
    m.setDesktopTransportCredential("synthetic-token-a");
    native.invoke.mockResolvedValueOnce(ok({ owner: "a" }));
    await m.desktopFetch("/api/desktop/deployments");
    await flush();
    m.setDesktopTransportCredential("synthetic-token-b");
    native.invoke.mockRejectedValueOnce(unreachable);
    await expect(m.desktopFetch("/api/desktop/deployments")).rejects.toBe(unreachable);
  });

  it("erases saved data on sign-out", async () => {
    const m = await load();
    m.setDesktopTransportCredential("synthetic-token-a");
    native.invoke.mockResolvedValueOnce(ok({ owner: "a" }));
    await m.desktopFetch("/api/desktop/deployments");
    await flush();
    m.setDesktopTransportCredential(undefined);
    await flush();
    expect(native.stored.entries).toEqual([]);
    m.setDesktopTransportCredential("synthetic-token-a");
    native.invoke.mockRejectedValueOnce(unreachable);
    await expect(m.desktopFetch("/api/desktop/deployments")).rejects.toBe(unreachable);
  });

  it.each(["/api/desktop/session", "/api/desktop/api-keys", "/api/desktop/pair/start", "/api/desktop/identity-providers", "/api/desktop/billing/portal"])("never saves %s", async path => {
    const m = await load();
    m.setDesktopTransportCredential("synthetic-token-a");
    native.invoke.mockResolvedValueOnce(ok({ secret: true }));
    await m.desktopFetch(path);
    await flush();
    native.invoke.mockRejectedValueOnce(unreachable);
    await expect(m.desktopFetch(path)).rejects.toBe(unreachable);
  });
});

describe("offline changes", () => {
  it("refuses a deploy before anything leaves the device and never queues it", async () => {
    const m = await load();
    vi.stubGlobal("navigator", { onLine: false });
    await expect(m.desktopFetch("/api/desktop/deployments/rel_1/execute", { method: "POST", body: "{}" })).rejects.toThrow(/Deploys never run while V19 is offline/);
    expect(native.invoke).not.toHaveBeenCalled();
  });

  it("says plainly that an unreachable change was not sent", async () => {
    const m = await load();
    native.invoke.mockRejectedValueOnce(unreachable);
    await expect(m.desktopFetch("/api/desktop/tickets/t_1/comments", { method: "POST", body: "{}" })).rejects.toThrow("You're offline, so this wasn't sent and nothing changed.");
  });

  it("does not claim a timed-out change was not sent", async () => {
    const m = await load();
    const timeout = "The service did not respond in time. No success was assumed; try again after checking connectivity.";
    native.invoke.mockRejectedValueOnce(timeout);
    await expect(m.desktopFetch("/api/desktop/tickets/t_1/comments", { method: "POST", body: "{}" })).rejects.toBe(timeout);
  });
});

describe("crash reports transport", () => {
  it("never attaches the sign-in credential to a crash report", async () => {
    const m = await load();
    m.setDesktopTransportCredential("synthetic-token-a");
    native.invoke.mockResolvedValueOnce({ status: 202, body: "{}", headers: {} });
    await m.desktopFetch("/api/desktop/crash-reports", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const request = native.invoke.mock.calls[0][1].request;
    expect(request.headers.authorization).toBeUndefined();
  });
});

describe("crash reporter", () => {
  const systemInfo = { platform: "macos", arch: "aarch64", version: "0.1.33" };
  async function reporter() {
    const m = await import("../../../desktop/src/lib/crashReporter");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 202 })));
    native.invoke.mockImplementation(async (command: string) => command === "get_system_info" ? systemInfo : null);
    return m;
  }

  it("sends nothing while crash reports are off (the default)", async () => {
    const m = await reporter();
    await m.reportCrash("window_error", new Error("boom"));
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends one scrubbed report per distinct bug when turned on", async () => {
    const m = await reporter();
    m.setCrashReportsEnabled(true);
    m.setCrashReportView("deployments");
    const error = new Error("failed for jane@acme.com at /Users/jane/acme/app.ts with ghp_" + "a".repeat(36));
    await m.reportCrash("window_error", error);
    await m.reportCrash("window_error", error);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe("/api/desktop/crash-reports");
    const body = String(init.body);
    expect(body).not.toMatch(/jane|acme|ghp_/);
    expect(JSON.parse(body)).toMatchObject({ kind: "window_error", appVersion: "0.1.33", platform: "macos", view: "deployments" });
  });

  it("deletes a native crash note without sending it when reports are off", async () => {
    const m = await reporter();
    native.invoke.mockImplementation(async (command: string) => command === "take_pending_crash_report" ? { message: "panic", location: "http.rs:1", occurred_at_unix: 1 } : systemInfo);
    m.setCrashReportsEnabled(false);
    await flush();
    expect(native.invoke).toHaveBeenCalledWith("take_pending_crash_report");
    expect(fetch).not.toHaveBeenCalled();
  });
});
