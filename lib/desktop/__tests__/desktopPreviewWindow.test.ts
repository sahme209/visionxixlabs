// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ invoke: vi.fn(), getPreview: vi.fn(), record: vi.fn(), handler: null as null | ((event: { payload: Record<string, unknown> }) => void) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: m.invoke }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { getPreview: m.getPreview, recordPreviewVisit: m.record } }));

import { applyPreviewEvent, currentPreview, endPreview, openPreview, runAgentPreviewStep, type PreviewSession } from "../../../desktop/src/lib/previewWindow";
import { runAppPlan } from "../../../desktop/src/lib/appControlRunner";
import { PreviewBeforeApproval, previewCandidates } from "../../../desktop/src/components/deploy/PreviewBeforeApproval";
import type { PreviewTarget, PreviewVisitView } from "../../preview/previewKernel";

const SHA = "a".repeat(40);
const target = (over: Partial<PreviewTarget> = {}): PreviewTarget => ({ host: "staging.acme.com", url: "https://staging.acme.com/", label: "Web · Staging", source: "hosting", environmentId: "e1", environmentName: "Staging", repositoryFullName: "acme/web", pullRequestNumber: null, liveCommitSha: SHA, liveSince: null, ...over });
const blank: PreviewSession = { sessionId: "pv_1", host: "staging.acme.com", label: "Web", actor: "person", approvalId: "apr1", agentRunId: null, seenCommitSha: SHA, startedAt: "2026-12-06T12:00:00.000Z", pages: [], refused: [], loaded: false, probe: null };
const event = (kind: string, over: Record<string, unknown> = {}) => ({ sessionId: "pv_1", kind, host: "staging.acme.com", path: "/", reason: "", title: "", ...over }) as never;
// The real @tauri-apps/api/event runs against a fake native bridge, as in releaseIntakeNavigation.test.ts.
const native = (on: boolean) => {
  const w = window as unknown as Record<string, unknown>;
  if (!on) { delete w.__TAURI_INTERNALS__; delete w.__TAURI_EVENT_PLUGIN_INTERNALS__; return; }
  w.__TAURI_INTERNALS__ = {
    transformCallback(callback: (event: { payload: Record<string, unknown> }) => void) { m.handler = callback; return 1; },
    async invoke(command: string) { if (command === "plugin:event|unlisten") m.handler = null; return 1; },
  };
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() { m.handler = null; } };
};
const fire = (kind: string, over: Record<string, unknown> = {}) => act(() => { m.handler?.({ payload: { sessionId: currentPreview()?.sessionId, kind, host: "staging.acme.com", path: "/", reason: "", title: "", ...over } }); });

beforeEach(() => {
  vi.clearAllMocks();
  m.handler = null;
  m.invoke.mockResolvedValue(undefined);
  m.record.mockImplementation(async (visit: Record<string, unknown>) => ({ ok: true, data: { visit: { id: "pv1", host: visit.host, actor: visit.actor, byName: "Dana", byYou: true, approvalId: visit.approvalId, repositoryFullName: "acme/web", commitSha: SHA, liveCommitSha: SHA, match: "same", buildChanged: false, startedAt: visit.startedAt, seconds: 5, pages: visit.pages, refusedCount: 0, probe: visit.probe ?? null } } }));
  native(true);
});
afterEach(async () => { await endPreview(); cleanup(); native(false); vi.useRealTimers(); });

describe("following the preview window", () => {
  it("counts a page as seen only once it finished loading, by path", () => {
    let session = applyPreviewEvent(blank, event("page", { path: "/orders?token=1" }), "t1");
    expect(session).toMatchObject({ loaded: false, pages: [{ path: "/orders", title: "", at: "t1" }] });
    session = applyPreviewEvent(session, event("loaded", { path: "/orders" }), "t2");
    expect(session.loaded).toBe(true);
    expect(session.pages).toHaveLength(1);
    session = applyPreviewEvent(session, event("title", { title: "Orders" }), "t3");
    expect(session.pages[0]!.title).toBe("Orders");
  });

  it("keeps refused navigations and ignores events from another session", () => {
    const session = applyPreviewEvent(blank, event("refused", { host: "evil.example", reason: "host_not_registered" }), "t1");
    expect(session.refused).toEqual([{ host: "evil.example", reason: "host_not_registered", at: "t1" }]);
    expect(applyPreviewEvent(blank, event("loaded", { sessionId: "pv_other" }))).toBe(blank);
  });
});

describe("opening the preview window", () => {
  it("refuses an address that is not registered before any window exists", async () => {
    const result = await openPreview({ target: target({ host: "www.example.org" }), allowedHosts: ["staging.acme.com"] });
    expect(result).toEqual({ ok: false, reason: "That host is not one of this workspace's registered addresses." });
    expect(m.invoke).not.toHaveBeenCalled();
  });

  it("is not offered outside the desktop app", async () => {
    native(false);
    expect((await openPreview({ target: target(), allowedHosts: ["staging.acme.com"] })).ok).toBe(false);
    expect(m.invoke).not.toHaveBeenCalled();
  });

  it("hands the native window the registered hosts and records the visit when the window closes", async () => {
    const opened = await openPreview({ target: target(), allowedHosts: ["staging.acme.com", "qa.acme.com"], approvalId: "apr1" });
    expect(opened.ok).toBe(true);
    expect(m.invoke).toHaveBeenCalledWith("preview_open", { input: expect.objectContaining({ url: "https://staging.acme.com/", allowedHosts: ["staging.acme.com", "qa.acme.com"] }) });
    fire("loaded", { path: "/" });
    fire("refused", { host: "evil.example", reason: "host_not_registered" });
    const outcome = await endPreview();
    expect(outcome.kind).toBe("recorded");
    expect(m.record).toHaveBeenCalledTimes(1);
    expect(m.record.mock.calls[0]![0]).toMatchObject({ host: "staging.acme.com", actor: "person", approvalId: "apr1", seenCommitSha: SHA, pages: [{ path: "/" }], refused: [{ host: "evil.example" }] });
    expect(currentPreview()).toBeNull();
  });

  it("records nothing when no page finished loading", async () => {
    await openPreview({ target: target(), allowedHosts: ["staging.acme.com"] });
    expect(await endPreview()).toEqual({ kind: "nothing_seen" });
    expect(m.record).not.toHaveBeenCalled();
  });

  it("says in plain words why the native window refused", async () => {
    m.invoke.mockRejectedValueOnce("preview_host_not_registered");
    expect(await openPreview({ target: target(), allowedHosts: ["staging.acme.com"] })).toEqual({ ok: false, reason: "That host is not one of this workspace's registered addresses." });
    expect(currentPreview()).toBeNull();
  });
});

describe("the Agent's preview step", () => {
  const step = { action: "preview" as const, host: "staging.acme.com", path: "/health", expect: "ok" };

  it("fails without opening anything when the host is not registered or the window is off", async () => {
    m.getPreview.mockResolvedValue({ ok: true, data: { enabled: true, canManage: false, targets: [target({ host: "qa.acme.com" })], visits: [] } });
    expect(await runAgentPreviewStep(step, "run1", () => false)).toEqual({ ok: false, reason: "staging.acme.com is not a registered preview address" });
    m.getPreview.mockResolvedValue({ ok: true, data: { enabled: false, canManage: false, targets: [], visits: [] } });
    expect(await runAgentPreviewStep(step, "run1", () => false)).toMatchObject({ ok: false, reason: "the preview window is switched off for this workspace" });
    expect(m.invoke).not.toHaveBeenCalled();
  });

  it("opens the page, asks the address what it answers and records an Agent visit tied to the run", async () => {
    m.getPreview.mockResolvedValue({ ok: true, data: { enabled: true, canManage: false, targets: [target()], visits: [] } });
    m.invoke.mockImplementation(async (command: string) => {
      if (command === "preview_open") setTimeout(() => m.handler?.({ payload: { sessionId: currentPreview()?.sessionId, kind: "loaded", host: "staging.acme.com", path: "/health", reason: "", title: "" } }), 5);
      if (command === "preview_probe") return { status: 200, sha256: "c".repeat(64), bytes: 20, ms: 42, textFound: true };
      return undefined;
    });
    const result = await runAgentPreviewStep(step, "run1", () => true);
    expect(result).toEqual({ ok: true, detail: "Preview staging.acme.com/health: loaded, answered 200 in 42 ms, contains “ok”, serving aaaaaaa. Visit recorded." });
    expect(m.record.mock.calls[0]![0]).toMatchObject({ actor: "agent", agentRunId: "run1", approvalId: null, probe: { status: 200, textFound: true } });
  });

  it("reports a failure when the page answers an error or lacks the expected text", async () => {
    m.getPreview.mockResolvedValue({ ok: true, data: { enabled: true, canManage: false, targets: [target()], visits: [] } });
    m.invoke.mockImplementation(async (command: string) => {
      if (command === "preview_open") setTimeout(() => m.handler?.({ payload: { sessionId: currentPreview()?.sessionId, kind: "loaded", host: "staging.acme.com", path: "/health", reason: "", title: "" } }), 5);
      if (command === "preview_probe") return { status: 200, sha256: null, bytes: 20, ms: 42, textFound: false };
      return undefined;
    });
    const result = await runAgentPreviewStep(step, "run1", () => true);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toContain("does NOT contain “ok”");
  });

  it("is carried by the app control runner, which returns what the preview saw as the run's detail", async () => {
    const preview = vi.fn(async () => ({ ok: true as const, detail: "Preview staging.acme.com: loaded, answered 200 in 9 ms, serving aaaaaaa. Visit recorded." }));
    const plan = { summary: "Check staging", steps: [{ action: "preview" as const, host: "staging.acme.com", path: "/" }] };
    expect(await runAppPlan(plan, { openView: vi.fn(), shouldStop: () => false, pace: 0, preview })).toEqual({ outcome: "completed", done: 1, total: 1, detail: "Preview staging.acme.com: loaded, answered 200 in 9 ms, serving aaaaaaa. Visit recorded." });
    expect(await runAppPlan(plan, { openView: vi.fn(), shouldStop: () => false, pace: 0 })).toMatchObject({ outcome: "failed", detail: "Step 1: the preview window is only in the V19 desktop app" });
    preview.mockResolvedValueOnce({ ok: false, reason: "staging.acme.com is not a registered preview address" } as never);
    expect(await runAppPlan(plan, { openView: vi.fn(), shouldStop: () => false, pace: 0, preview })).toMatchObject({ outcome: "failed", done: 0 });
  });
});

describe("See it running on a deploy approval", () => {
  const approval = { id: "apr1", repositoryFullName: "acme/web", commitSha: SHA };
  const visit = (over: Partial<PreviewVisitView> = {}): PreviewVisitView => ({ id: "v1", host: "staging.acme.com", actor: "person", byName: "Dana", byYou: false, approvalId: "apr1", repositoryFullName: "acme/web", commitSha: SHA, liveCommitSha: SHA, match: "same", buildChanged: false, startedAt: "2026-12-06T12:00:00Z", seconds: 120, pages: [{ path: "/", title: "", at: "" }], refusedCount: 0, probe: null, ...over });

  it("offers this change's addresses, the ones serving this commit first, and leaves out other repositories", () => {
    const list = previewCandidates([target({ host: "old.acme.com", liveCommitSha: "b".repeat(40) }), target({ host: "other.acme.com", repositoryFullName: "acme/api" }), target({ host: "status.acme.com", source: "watch", repositoryFullName: null, liveCommitSha: null }), target()], "acme/web", SHA);
    expect(list.map((t) => t.host)).toEqual(["staging.acme.com", "old.acme.com", "status.acme.com"]);
  });

  it("shows who already looked, and nothing to open when the window is switched off", () => {
    render(createElement(PreviewBeforeApproval, { approval, data: { enabled: false, canManage: false, targets: [target()], visits: [visit(), visit({ id: "v2", approvalId: "other" })] }, onRecorded: vi.fn() }));
    expect(screen.getByText("Dana looked at staging.acme.com for 2 minutes, 1 page, serving this commit.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "See it running" })).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("warns before opening an address that serves a different commit", () => {
    render(createElement(PreviewBeforeApproval, { approval, data: { enabled: true, canManage: false, targets: [target(), target({ host: "old.acme.com", liveCommitSha: "b".repeat(40) })], visits: [] }, onRecorded: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "See it running" }));
    expect(screen.getByText("Serving this commit.")).toBeTruthy();
    expect(screen.getByText(/What you see here is not what you would approve/)).toBeTruthy();
  });

  it("opens the one address directly, shows the open window, and refreshes the evidence after Done looking", async () => {
    const onRecorded = vi.fn();
    render(createElement(PreviewBeforeApproval, { approval, data: { enabled: true, canManage: false, targets: [target()], visits: [] }, onRecorded }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "See it running" })); });
    expect(m.invoke).toHaveBeenCalledWith("preview_open", expect.anything());
    expect(screen.getByRole("status").textContent).toContain("Preview window open on staging.acme.com");
    fire("loaded", { path: "/" });
    expect(screen.getByRole("status").textContent).toContain("1 page");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Done looking" })); });
    expect(m.record.mock.calls[0]![0]).toMatchObject({ approvalId: "apr1" });
    expect(onRecorded).toHaveBeenCalled();
  });

  it("offers nothing when the workspace has no address for this change", () => {
    const { container } = render(createElement(PreviewBeforeApproval, { approval, data: { enabled: true, canManage: false, targets: [target({ repositoryFullName: "acme/api" })], visits: [] }, onRecorded: vi.fn() }));
    expect(container.querySelector("button")).toBeNull();
  });
});

describe("the native preview window's guards (source contract)", () => {
  const root = path.resolve(__dirname, "../../../desktop/src-tauri");
  const rust = readFileSync(path.join(root, "src/preview.rs"), "utf8");
  const main = readFileSync(path.join(root, "src/main.rs"), "utf8");

  it("gives the preview window no access to the app's native commands", () => {
    const capabilities = JSON.parse(readFileSync(path.join(root, "capabilities/default.json"), "utf8")) as { windows: string[] };
    expect(capabilities.windows).toEqual(["main"]);
    expect(rust).toContain('const WINDOW: &str = "preview"');
  });

  it("uses a throwaway profile and refuses new windows, downloads and unregistered navigation", () => {
    expect(rust).toContain(".incognito(true)");
    expect(rust).toContain("NewWindowResponse::Deny");
    expect(rust).toMatch(/\.on_download\(move \|_webview, event\| \{[\s\S]{0,400}?false/);
    expect(rust).toMatch(/\.on_navigation\(move \|target\| \{[\s\S]{0,300}?decide\(/);
    expect(rust).toContain("reqwest::redirect::Policy::none()");
  });

  it("registers the commands and closes the preview with the main window", () => {
    for (const command of ["preview::preview_open", "preview::preview_navigate", "preview::preview_close", "preview::preview_probe"]) expect(main).toContain(command);
    expect(main).toContain("preview::close_all");
  });
});
