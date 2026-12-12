// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ invoke: vi.fn(), getPreview: vi.fn(), record: vi.fn(), shot: vi.fn(), readShot: vi.fn(), shrink: vi.fn(), pulls: vi.fn(), pull: vi.fn(), note: vi.fn(), handler: null as null | ((event: { payload: Record<string, unknown> }) => void) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: m.invoke }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { getPreview: m.getPreview, recordPreviewVisit: m.record, savePreviewNote: m.note, recordPreviewScreenshot: m.shot, getPreviewScreenshot: m.readShot, listGithubPulls: m.pulls, readGithubPull: m.pull, readRunnerTestJob: async () => ({ ok: true, data: null }) } }));
vi.mock("../../../desktop/src/lib/previewShot", () => ({ shrinkToJpeg: m.shrink }));

import { PICTURE_SETTLE_MS, applyPreviewEvent, currentPreview, endPreview, openPreview, runAgentPreviewStep, type PreviewSession } from "../../../desktop/src/lib/previewWindow";
import { runAppPlan } from "../../../desktop/src/lib/appControlRunner";
import { PreviewBeforeApproval, PreviewLook, VisitPictures, previewCandidates, subjectCandidates } from "../../../desktop/src/components/deploy/PreviewBeforeApproval";
import { PullRequestsPanel } from "../../../desktop/src/components/pulls/PullRequestsPanel";
import type { PreviewTarget, PreviewVisitView } from "../../preview/previewKernel";

const SHA = "a".repeat(40);
const target = (over: Partial<PreviewTarget> = {}): PreviewTarget => ({ host: "staging.acme.com", url: "https://staging.acme.com/", label: "Web · Staging", source: "hosting", environmentId: "e1", environmentName: "Staging", repositoryFullName: "acme/web", pullRequestNumber: null, liveCommitSha: SHA, liveSince: null, ...over });
const blank: PreviewSession = { sessionId: "pv_1", host: "staging.acme.com", label: "Web", actor: "person", approvalId: "apr1", pullRequest: null, gatewayRequestId: null, agentRunId: null, seenCommitSha: SHA, startedAt: "2026-12-06T12:00:00.000Z", pages: [], refused: [], loaded: false, probe: null, keepPictures: false, pictures: 0, size: "desktop" };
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
  m.record.mockImplementation(async (visit: Record<string, unknown>) => ({ ok: true, data: { visit: { id: "pv1", host: visit.host, actor: visit.actor, byName: "Dana", byYou: true, approvalId: visit.approvalId, repositoryFullName: "acme/web", commitSha: SHA, liveCommitSha: SHA, match: "same", buildChanged: false, startedAt: visit.startedAt, seconds: 5, pages: visit.pages, refusedCount: 0, probe: visit.probe ?? null, screenshots: [] } } }));
  m.shrink.mockResolvedValue({ width: 1280, height: 800, dataBase64: "/9j/AAAA" });
  m.shot.mockImplementation(async (_visitId: string, picture: { path: string }) => ({ ok: true, data: { screenshot: { position: 1, path: picture.path, takenAt: "2026-12-06T12:00:00.000Z", width: 1280, height: 800, bytes: 6, sha256: "f".repeat(64) } } }));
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

describe("pictures of the pages looked at", () => {
  const captures = () => m.invoke.mock.calls.filter((call) => call[0] === "preview_capture").length;
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(PICTURE_SETTLE_MS + 50); });

  it("takes none unless the workspace keeps pictures", async () => {
    vi.useFakeTimers();
    await openPreview({ target: target(), allowedHosts: ["staging.acme.com"] });
    fire("loaded", { path: "/" });
    await settle();
    expect(captures()).toBe(0);
    const outcome = await endPreview();
    expect(outcome).toMatchObject({ kind: "recorded", picturesLost: 0 });
    expect(m.shot).not.toHaveBeenCalled();
  });

  it("takes one per page once it has settled and files them after the visit is recorded", async () => {
    vi.useFakeTimers();
    m.invoke.mockImplementation(async (command: string) => command === "preview_capture" ? new Uint8Array([0x89, 0x50]).buffer : undefined);
    await openPreview({ target: target(), allowedHosts: ["staging.acme.com"], approvalId: "apr1", keepPictures: true });
    fire("page", { path: "/" });
    await settle();
    expect(captures()).toBe(0); // nothing finished loading yet
    fire("loaded", { path: "/" });
    await settle();
    expect(m.invoke).toHaveBeenCalledWith("preview_capture", { input: { sessionId: currentPreview()!.sessionId } });
    expect(currentPreview()!.pictures).toBe(1);
    fire("page", { path: "/orders?token=abc" });
    await settle();
    fire("page", { path: "/" });
    await settle();
    expect(captures()).toBe(2); // the first page already has its picture
    const outcome = await endPreview();
    expect(m.record).toHaveBeenCalledTimes(1);
    expect(m.shot.mock.calls.map((call) => [call[0], call[1].path, call[1].dataBase64])).toEqual([["pv1", "/", "/9j/AAAA"], ["pv1", "/orders", "/9j/AAAA"]]);
    expect(outcome).toMatchObject({ kind: "recorded", picturesLost: 0 });
    expect(outcome.kind === "recorded" && outcome.visit.screenshots.map((picture) => picture.path)).toEqual(["/", "/orders"]);
  });

  it("drops a picture when the page moved on while it was taken", async () => {
    vi.useFakeTimers();
    let moved = false;
    m.invoke.mockImplementation(async (command: string) => {
      if (command !== "preview_capture") return undefined;
      if (!moved) { moved = true; m.handler?.({ payload: { sessionId: currentPreview()?.sessionId, kind: "page", host: "staging.acme.com", path: "/next", reason: "", title: "" } }); }
      return new Uint8Array([0x89, 0x50]).buffer;
    });
    await openPreview({ target: target(), allowedHosts: ["staging.acme.com"], keepPictures: true });
    fire("loaded", { path: "/" });
    await settle();
    expect(currentPreview()!.pictures).toBe(0);
    await settle();
    expect(currentPreview()!.pictures).toBe(1);
    await endPreview();
    expect(m.shot.mock.calls.map((call) => call[1].path)).toEqual(["/next"]);
  });

  it("still records the visit when a picture cannot be taken or saved, and says how many were lost", async () => {
    vi.useFakeTimers();
    m.invoke.mockImplementation(async (command: string) => { if (command === "preview_capture") throw "preview_capture_failed"; return undefined; });
    await openPreview({ target: target(), allowedHosts: ["staging.acme.com"], keepPictures: true });
    fire("loaded", { path: "/" });
    await settle();
    expect(currentPreview()!.pictures).toBe(0);
    m.invoke.mockImplementation(async (command: string) => command === "preview_capture" ? new Uint8Array([0x89, 0x50]).buffer : undefined);
    fire("page", { path: "/orders" });
    await settle();
    m.shot.mockResolvedValue({ ok: false, error: "screenshots_off" });
    const outcome = await endPreview();
    expect(outcome).toMatchObject({ kind: "recorded", picturesLost: 1 });
    expect(outcome.kind === "recorded" && outcome.visit.screenshots).toEqual([]);
  });

  it("tells the person before they open the window, and shows a visit's pictures only when asked", async () => {
    render(createElement(PreviewBeforeApproval, { approval: { id: "apr1", repositoryFullName: "acme/web", commitSha: SHA }, data: { enabled: true, screenshots: true, canManage: false, targets: [target()], visits: [] }, onRecorded: vi.fn() }));
    expect(screen.getByText("Your workspace keeps a picture of each page you open here, with your visit.")).toBeTruthy();
    cleanup();
    m.readShot.mockResolvedValue({ ok: true, data: { dataBase64: "/9j/AAAA", sha256: "f".repeat(64), path: "/orders" } });
    render(createElement(VisitPictures, { visit: { id: "pv1", host: "staging.acme.com", screenshots: [{ position: 1, path: "/orders", takenAt: "2026-12-06T12:00:00.000Z", width: 1280, height: 800, bytes: 6, sha256: "f".repeat(64) }] } }));
    expect(m.readShot).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Show 1 picture" })); });
    expect(m.readShot).toHaveBeenCalledWith("pv1", 1);
    expect((screen.getByAltText("staging.acme.com/orders as it looked during the visit") as HTMLImageElement).src).toBe("data:image/jpeg;base64,/9j/AAAA");
    m.readShot.mockResolvedValue({ ok: false, error: "screenshot_not_found" });
    cleanup();
    render(createElement(VisitPictures, { visit: { id: "pv2", host: "staging.acme.com", screenshots: [{ position: 1, path: "/", takenAt: "", width: 16, height: 16, bytes: 1, sha256: "" }] } }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Show 1 picture" })); });
    expect(screen.getByText("This picture could not be loaded.")).toBeTruthy();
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
  const visit = (over: Partial<PreviewVisitView> = {}): PreviewVisitView => ({ id: "v1", host: "staging.acme.com", actor: "person", byName: "Dana", byYou: false, approvalId: "apr1", pullRequestNumber: null, gatewayRequestId: null, repositoryFullName: "acme/web", commitSha: SHA, liveCommitSha: SHA, match: "same", buildChanged: false, startedAt: "2026-12-06T12:00:00Z", seconds: 120, pages: [{ path: "/", title: "", at: "" }], refusedCount: 0, probe: null, screenshots: [], ...over });

  it("offers this change's addresses, the ones serving this commit first, and leaves out other repositories", () => {
    const list = previewCandidates([target({ host: "old.acme.com", liveCommitSha: "b".repeat(40) }), target({ host: "other.acme.com", repositoryFullName: "acme/api" }), target({ host: "status.acme.com", source: "watch", repositoryFullName: null, liveCommitSha: null }), target()], "acme/web", SHA);
    expect(list.map((t) => t.host)).toEqual(["staging.acme.com", "old.acme.com", "status.acme.com"]);
  });

  it("shows who already looked, and nothing to open when the window is switched off", () => {
    render(createElement(PreviewBeforeApproval, { approval, data: { enabled: false, canManage: false, targets: [target()], visits: [visit(), visit({ id: "v2", approvalId: "other" })] }, onRecorded: vi.fn() }));
    // One line first: who has seen it running, how long ago, and that it was this commit.
    expect(screen.getByText(/^Seen running by Dana, .+, serving this commit\.$/)).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the look" }));
    expect(screen.getByText(/Dana looked at staging\.acme\.com for 2 minutes, 1 page, serving this commit\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "See it running" })).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("shows what each person checked, and lets you say what you checked on your own recent look", async () => {
    const recent = new Date(Date.now() - 10 * 60_000).toISOString();
    m.note.mockResolvedValue({ ok: true, data: { visit: visit({ id: "v3", byYou: true, startedAt: recent, note: "checkout totals" }) } });
    render(createElement(PreviewBeforeApproval, { approval, data: { enabled: true, canManage: false, targets: [target()], visits: [visit({ note: "the mobile menu" }), visit({ id: "v3", byYou: true, startedAt: recent })] }, onRecorded: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "Show all 2 looks" }));
    expect(screen.getByText("Dana checked: the mobile menu")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Say what you checked" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "checkout totals" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    expect(m.note).toHaveBeenCalledWith("v3", "checkout totals");
    expect(screen.getByText("You checked: checkout totals")).toBeTruthy();
  });

  it("says nobody has seen it yet only where a look is possible", () => {
    const { unmount } = render(createElement(PreviewBeforeApproval, { approval, data: { enabled: true, canManage: false, targets: [target()], visits: [] }, onRecorded: vi.fn() }));
    expect(screen.getByText("Nobody has seen this running yet.")).toBeTruthy();
    unmount();
    render(createElement(PreviewBeforeApproval, { approval, data: { enabled: true, canManage: false, targets: [target({ repositoryFullName: "acme/api" })], visits: [] }, onRecorded: vi.fn() }));
    expect(screen.queryByText("Nobody has seen this running yet.")).toBeNull();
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

describe("See it running on a pull request and on an agent's request", () => {
  const visit = (over: Partial<PreviewVisitView> = {}): PreviewVisitView => ({ id: "v1", host: "pr-42.acme.com", actor: "person", byName: "Dana", byYou: false, approvalId: null, pullRequestNumber: 42, gatewayRequestId: null, repositoryFullName: "acme/web", commitSha: SHA, liveCommitSha: SHA, match: "same", buildChanged: false, startedAt: "2026-12-06T12:00:00Z", seconds: 120, pages: [{ path: "/", title: "", at: "" }], refusedCount: 0, probe: null, screenshots: [], ...over });
  const prPreview = target({ host: "pr-42.acme.com", url: "https://pr-42.acme.com/", label: "Web · pull request #42", source: "hosting_preview", environmentId: null, environmentName: null, pullRequestNumber: 42 });
  const pull = (over: Record<string, unknown> = {}) => ({ repository: "acme/web", number: 42, title: "Faster checkout", body: "", author: "sam", htmlUrl: "", open: true, merged: false, draft: false, fork: false, headRef: "checkout", headSha: SHA, targetBranch: "main", verdict: { state: "success", description: "", reasons: [], environments: [] }, requirements: [], statusPosted: "posted", checks: [], reviews: [], commits: [], files: [], filesComplete: true, approvals: [], previewVisits: [], ...over });
  const openPull = async () => {
    m.pulls.mockResolvedValue({ ok: true, data: { repositories: [{ repository: "acme/web", ok: true, pulls: [{ number: 42, title: "Faster checkout", author: "sam", targetBranch: "main", draft: false, mergeCheck: "success", tests: null }] }] } });
    render(createElement(PullRequestsPanel, { active: true }));
    const row = await screen.findByText("Faster checkout");
    await act(async () => { fireEvent.click(row); });
  };

  it("offers a pull request its own preview first, then the repository's addresses, never another repository's", () => {
    const list = subjectCandidates([target(), target({ host: "other.acme.com", repositoryFullName: "acme/api" }), target({ host: "status.acme.com", source: "watch", repositoryFullName: null, liveCommitSha: null }), prPreview], { kind: "pull_request", repository: "Acme/Web", number: 42, headSha: SHA });
    expect(list.map((t) => t.host)).toEqual(["pr-42.acme.com", "staging.acme.com"]);
  });

  it("offers an agent's request only the addresses of the environment it names", () => {
    const list = subjectCandidates([target(), target({ host: "prod.acme.com", environmentId: "e2" }), prPreview], { kind: "agent_request", id: "gw1", environmentId: "e1" });
    expect(list.map((t) => t.host)).toEqual(["staging.acme.com"]);
  });

  it("offers a merge approval the repository's addresses whatever prefix the approval carries", () => {
    expect(previewCandidates([target()], "github:acme/web", SHA).map((t) => t.host)).toEqual(["staging.acme.com"]);
    expect(previewCandidates([target()], "forgejo:Acme/Web", SHA).map((t) => t.host)).toEqual(["staging.acme.com"]);
  });

  it("records a look on the pull request it was opened from", async () => {
    const onRecorded = vi.fn();
    render(createElement(PreviewLook, { subject: { kind: "pull_request", repository: "acme/web", number: 42, headSha: SHA }, data: { enabled: true, canManage: false, targets: [prPreview], visits: [] }, visits: [], onRecorded }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "See it running" })); });
    fire("loaded", { host: "pr-42.acme.com", path: "/" });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Done looking" })); });
    expect(m.record.mock.calls[0]![0]).toMatchObject({ host: "pr-42.acme.com", approvalId: null, pullRequest: { repository: "acme/web", number: 42 }, gatewayRequestId: null });
    expect(onRecorded).toHaveBeenCalled();
  });

  it("records a look on the agent's request it was opened from, with no build claim", async () => {
    render(createElement(PreviewLook, { subject: { kind: "agent_request", id: "gw1", environmentId: "e1" }, data: { enabled: true, canManage: false, targets: [target(), target({ host: "staging-admin.acme.com" })], visits: [] }, visits: [], onRecorded: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "See it running" }));
    expect(screen.queryByText("Serving this commit.")).toBeNull();
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Open" })[0]!); });
    fire("loaded", { path: "/" });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Done looking" })); });
    expect(m.record.mock.calls[0]![0]).toMatchObject({ approvalId: null, pullRequest: null, gatewayRequestId: "gw1" });
  });

  it("shows on the pull request page, with who already looked", async () => {
    m.getPreview.mockResolvedValue({ ok: true, data: { enabled: true, canManage: false, targets: [prPreview], visits: [] } });
    m.pull.mockResolvedValue({ ok: true, data: pull({ previewVisits: [visit()] }) });
    await openPull();
    const section = await screen.findByRole("region", { name: "See it running" });
    expect(section.textContent).toMatch(/Seen running by Dana, .+, serving this commit\./);
    fireEvent.click(within(section).getByRole("button", { name: "Show the look" }));
    expect(section.textContent).toContain("Dana looked at pr-42.acme.com for 2 minutes, 1 page, serving this commit.");
    expect(screen.getByRole("button", { name: "See it running" })).toBeTruthy();
  });

  it("does not count a look taken before the latest push as a look at this commit", async () => {
    m.getPreview.mockResolvedValue({ ok: true, data: { enabled: true, canManage: false, targets: [prPreview], visits: [] } });
    m.pull.mockResolvedValue({ ok: true, data: pull({ previewVisits: [visit({ commitSha: "c".repeat(40), liveCommitSha: "c".repeat(40) })] }) });
    await openPull();
    const section = await screen.findByRole("region", { name: "See it running" });
    expect(section.textContent).toContain("Nobody has seen the latest commit running. The only look was at an earlier commit.");
    fireEvent.click(within(section).getByRole("button", { name: "Show the look" }));
    expect(section.textContent).toContain("at the earlier commit ccccccc.");
    expect(section.textContent).not.toContain("serving this commit");
  });

  it("stays off the pull request page when there is no address for it and nobody looked", async () => {
    m.getPreview.mockResolvedValue({ ok: true, data: { enabled: true, canManage: false, targets: [target({ repositoryFullName: "acme/api" })], visits: [] } });
    m.pull.mockResolvedValue({ ok: true, data: pull() });
    await openPull();
    await screen.findByRole("region", { name: "V19 merge check" });
    expect(screen.queryByRole("region", { name: "See it running" })).toBeNull();
  });

  it("keeps the looks on a merged pull request but offers nothing to open", async () => {
    m.getPreview.mockResolvedValue({ ok: true, data: { enabled: true, canManage: false, targets: [prPreview], visits: [] } });
    m.pull.mockResolvedValue({ ok: true, data: pull({ open: false, merged: true, previewVisits: [visit()] }) });
    await openPull();
    const section = await screen.findByRole("region", { name: "See it running" });
    expect(section.textContent).toContain("Looks recorded on this pull request.");
    expect(screen.queryByRole("button", { name: "See it running" })).toBeNull();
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

  it("takes a picture only of the preview window's own page, on a registered address, from the webview itself", () => {
    const capture = readFileSync(path.join(root, "src/preview_capture.rs"), "utf8");
    const command = rust.slice(rust.indexOf("pub async fn preview_capture"), rust.indexOf("fn hex("));
    // The session must be open and the window on a registered address before anything is captured.
    expect(command.indexOf("session_hosts(&input.session_id)")).toBeGreaterThan(-1);
    expect(command.indexOf("decide(&current, &hosts)")).toBeLessThan(command.indexOf("with_webview"));
    expect(command).toContain("app.get_webview_window(WINDOW)");
    expect(command).toContain("usable_png");
    expect(main).toContain("preview::preview_capture");
    // Each platform's webview takes the picture; nothing captures the screen or another window.
    expect(capture).toContain("SnapshotRegion::Visible");
    expect(capture).toContain("takeSnapshotWithConfiguration_completionHandler");
    expect(capture).toContain("CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG");
    expect(`${capture}${rust}`).not.toMatch(/xcap|screenshots::|CGWindowListCreateImage|BitBlt|scrap::/);
  });

  it("registers the commands and closes the preview with the main window", () => {
    for (const command of ["preview::preview_open", "preview::preview_navigate", "preview::preview_close", "preview::preview_probe"]) expect(main).toContain(command);
    expect(main).toContain("preview::close_all");
  });
});
