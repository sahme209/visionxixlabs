/**
 * Preview window, desktop side: opens the native preview window on one of the workspace's registered
 * addresses, follows what happens in it, and records the visit as evidence when it closes.
 *
 * One preview at a time. The list of registered hosts comes from the V19 server with every open and is
 * handed to the native window, which refuses everything else (desktop/src-tauri/src/preview.rs). Pages are
 * recorded by path only. A visit with no loaded page is not recorded: nothing was seen.
 *
 * When the workspace keeps pictures, the window is asked for one picture of each page once it has settled
 * (the first time each path is seen, up to the limit). Pictures are shrunk here and filed with the visit
 * after it is recorded. A picture that cannot be taken or saved never stops the visit being recorded.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AppControlStep } from "../../../lib/axiom/agentRuntime/appControl";
import {
  PREVIEW_MAX_PAGES, PREVIEW_MAX_REFUSALS, PREVIEW_MAX_SCREENSHOTS, PREVIEW_REFUSAL_LABEL, cleanPreviewPath, decidePreviewNavigation, picturesWords,
  type PreviewActor, type PreviewPage, type PreviewProbe, type PreviewRefused, type PreviewScreenshotView, type PreviewSize, type PreviewTarget, type PreviewVisitView,
} from "../../../lib/preview/previewKernel";
import { desktopClient } from "./desktopClient";
import { shrinkToJpeg } from "./previewShot";

export interface PreviewSession {
  sessionId: string;
  host: string;
  label: string;
  actor: PreviewActor;
  approvalId: string | null;
  /** The pull request or Agent gateway request the look is for, when it is not a deploy approval. */
  pullRequest: { repository: string; number: number } | null;
  gatewayRequestId: string | null;
  agentRunId: string | null;
  seenCommitSha: string | null;
  startedAt: string;
  pages: PreviewPage[];
  refused: PreviewRefused[];
  loaded: boolean;
  probe: PreviewProbe | null;
  /** The workspace keeps a picture of each page looked at. */
  keepPictures: boolean;
  /** The window size of this look. */
  size: PreviewSize;
  /** Pictures taken so far in this visit. */
  pictures: number;
}

/** A picture waiting to be filed with the visit. */
interface PendingPicture { path: string; takenAt: string; width: number; height: number; dataBase64: string }

/** How long a page is left to settle before its picture is taken. */
export const PICTURE_SETTLE_MS = 1200;

export type PreviewOutcome =
  | { kind: "recorded"; visit: PreviewVisitView; /** Pictures taken that could not be saved. */ picturesLost: number }
  | { kind: "nothing_seen" }
  | { kind: "not_recorded"; error: string };

type NativeEvent = { sessionId: string; kind: "loaded" | "page" | "title" | "refused" | "closed"; host: string; path: string; reason: string; title: string };

const isNative = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let session: PreviewSession | null = null;
let lastOutcome: PreviewOutcome | null = null;
let unlisten: (() => void) | null = null;
let finishing: Promise<PreviewOutcome> | null = null;
let pending: PendingPicture[] = [];
let pictureTimer: ReturnType<typeof setTimeout> | null = null;
let picturing: Promise<void> | null = null;
const listeners = new Set<() => void>();
const loadWaiters = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };

export function subscribePreview(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const currentPreview = (): PreviewSession | null => session;
export const lastPreviewOutcome = (): PreviewOutcome | null => lastOutcome;
export const clearPreviewOutcome = () => { lastOutcome = null; changed(); };

const nowIso = () => new Date().toISOString();

/** Applies one native event to the session. Exported for tests. */
export function applyPreviewEvent(current: PreviewSession, event: NativeEvent, at: string = nowIso()): PreviewSession {
  if (event.sessionId !== current.sessionId) return current;
  if (event.kind === "loaded" || event.kind === "page") {
    const path = cleanPreviewPath(event.path);
    const last = current.pages[current.pages.length - 1];
    const pages = last?.path === path || current.pages.length >= PREVIEW_MAX_PAGES ? current.pages : [...current.pages, { path, title: "", at }];
    // Only a finished load counts as seen; an address read from the window before that does not.
    return { ...current, pages, loaded: current.loaded || event.kind === "loaded" };
  }
  if (event.kind === "title") {
    if (current.pages.length === 0) return current;
    const pages = current.pages.slice();
    pages[pages.length - 1] = { ...pages[pages.length - 1]!, title: event.title.slice(0, 120) };
    return { ...current, pages };
  }
  if (event.kind === "refused") {
    if (current.refused.length >= PREVIEW_MAX_REFUSALS) return current;
    return { ...current, refused: [...current.refused, { host: event.host, reason: event.reason, at }] };
  }
  return current;
}

const lastPath = (current: PreviewSession | null) => current?.pages[current.pages.length - 1]?.path ?? null;

/** Takes one picture of the page the window shows now, unless that path already has one. */
async function takePicture(sessionId: string): Promise<void> {
  const path = lastPath(session);
  if (!session || session.sessionId !== sessionId || !session.keepPictures || !session.loaded || !path) return;
  if (pending.length >= PREVIEW_MAX_SCREENSHOTS || pending.some((picture) => picture.path === path)) return;
  const png = await invoke<ArrayBuffer | Uint8Array | number[]>("preview_capture", { input: { sessionId } }).catch(() => null);
  const takenAt = nowIso();
  // The page moved on while the picture was being taken: it could show either page, so it is not kept.
  if (!png || session?.sessionId !== sessionId || lastPath(session) !== path) return;
  const small = await shrinkToJpeg(Array.isArray(png) ? new Uint8Array(png) : png);
  if (!small || session?.sessionId !== sessionId || pending.length >= PREVIEW_MAX_SCREENSHOTS || pending.some((picture) => picture.path === path)) return;
  pending.push({ path, takenAt, ...small });
  session = { ...session, pictures: pending.length };
  changed();
}

function runPicture(sessionId: string): Promise<void> {
  const run = (picturing ?? Promise.resolve()).then(() => takePicture(sessionId)).catch(() => undefined);
  picturing = run;
  void run.then(() => { if (picturing === run) picturing = null; });
  return run;
}

function schedulePicture(sessionId: string) {
  if (pictureTimer) clearTimeout(pictureTimer);
  pictureTimer = setTimeout(() => { pictureTimer = null; void runPicture(sessionId); }, PICTURE_SETTLE_MS);
}

/** Takes the picture of the current page now if it is still owed, and waits for it. Used before the Agent closes the window. */
async function settlePictures(sessionId: string): Promise<void> {
  if (!session || session.sessionId !== sessionId || !session.keepPictures) return;
  if (pictureTimer) { clearTimeout(pictureTimer); pictureTimer = null; }
  await runPicture(sessionId);
}

async function record(ended: PreviewSession, pictures: PendingPicture[]): Promise<PreviewOutcome> {
  if (!ended.loaded || ended.pages.length === 0) return { kind: "nothing_seen" };
  const result = await desktopClient.recordPreviewVisit({
    host: ended.host, actor: ended.actor, approvalId: ended.approvalId, pullRequest: ended.pullRequest, gatewayRequestId: ended.gatewayRequestId, agentRunId: ended.agentRunId, startedAt: ended.startedAt, endedAt: nowIso(),
    seenCommitSha: ended.seenCommitSha, pages: ended.pages, refused: ended.refused, probe: ended.probe, size: ended.size,
  }).catch(() => ({ ok: false as const, error: "preview_history_unavailable" }));
  if (!result.ok) return { kind: "not_recorded", error: result.error };
  // Pictures are filed one at a time after the visit exists. One that fails is counted, never retried blindly.
  const kept: PreviewScreenshotView[] = [];
  for (const picture of pictures) {
    const saved = await desktopClient.recordPreviewScreenshot(result.data.visit.id, picture).catch(() => ({ ok: false as const, error: "preview_history_unavailable" }));
    if (saved.ok) kept.push(saved.data.screenshot);
  }
  return { kind: "recorded", visit: { ...result.data.visit, screenshots: kept }, picturesLost: pictures.length - kept.length };
}

/** Ends the session (the window is already closed or about to be) and records the visit once. */
function finish(sessionId: string): Promise<PreviewOutcome> {
  if (!session || session.sessionId !== sessionId) return finishing ?? Promise.resolve(lastOutcome ?? { kind: "nothing_seen" });
  const ended = session;
  const pictures = pending;
  session = null;
  pending = [];
  if (pictureTimer) { clearTimeout(pictureTimer); pictureTimer = null; }
  if (unlisten) { unlisten(); unlisten = null; }
  for (const waiter of loadWaiters) waiter();
  changed();
  finishing = record(ended, pictures).then((outcome) => { lastOutcome = outcome; finishing = null; changed(); return outcome; });
  return finishing;
}

export interface OpenPreviewInput {
  target: Pick<PreviewTarget, "host" | "label" | "liveCommitSha">;
  /** Every registered host; the window may move between them. */
  allowedHosts: readonly string[];
  path?: string;
  actor?: PreviewActor;
  approvalId?: string | null;
  pullRequest?: { repository: string; number: number } | null;
  gatewayRequestId?: string | null;
  agentRunId?: string | null;
  /** The workspace keeps a picture of each page looked at (from the server's answer, never a local choice). */
  keepPictures?: boolean;
  /** "phone" opens the window at a phone's width. */
  size?: PreviewSize;
}

/** Opens the preview window. Returns a plain-English reason when it cannot. */
export async function openPreview(input: OpenPreviewInput): Promise<{ ok: true; sessionId: string } | { ok: false; reason: string }> {
  if (!isNative()) return { ok: false, reason: "The preview window is part of the V19 desktop app." };
  const decision = decidePreviewNavigation(`https://${input.target.host}${input.path ?? "/"}`, input.allowedHosts);
  if (!decision.ok) return { ok: false, reason: PREVIEW_REFUSAL_LABEL[decision.reason] };
  if (session) await endPreview();
  if (finishing) await finishing;
  const sessionId = `pv_${crypto.randomUUID()}`;
  const next: PreviewSession = {
    sessionId, host: decision.host, label: input.target.label, actor: input.actor ?? "person", approvalId: input.approvalId ?? null, pullRequest: input.pullRequest ?? null, gatewayRequestId: input.gatewayRequestId ?? null, agentRunId: input.agentRunId ?? null,
    seenCommitSha: input.target.liveCommitSha, startedAt: nowIso(), pages: [], refused: [], loaded: false, probe: null,
    keepPictures: input.keepPictures === true, pictures: 0, size: input.size === "phone" ? "phone" : "desktop",
  };
  try {
    const stop = await listen<NativeEvent>("v19-preview", (event) => {
      const payload = event.payload;
      if (!session || payload.sessionId !== session.sessionId) return;
      if (payload.kind === "closed") { void finish(payload.sessionId); return; }
      session = applyPreviewEvent(session, payload);
      if (payload.kind === "loaded") for (const waiter of loadWaiters) waiter();
      if (session.keepPictures && session.loaded && (payload.kind === "loaded" || payload.kind === "page")) schedulePicture(session.sessionId);
      changed();
    });
    session = next;
    pending = [];
    lastOutcome = null;
    unlisten = stop;
    changed();
    await invoke("preview_open", { input: { sessionId, url: decision.url, allowedHosts: [...input.allowedHosts], ...(next.size === "phone" ? { size: "phone" } : {}) } });
    return { ok: true, sessionId };
  } catch (error) {
    if (session?.sessionId === sessionId) { session = null; if (unlisten) { unlisten(); unlisten = null; } changed(); }
    const code = typeof error === "string" ? error.replace(/^preview_/, "") : "";
    return { ok: false, reason: (PREVIEW_REFUSAL_LABEL as Record<string, string>)[code] ?? "The preview window could not be opened." };
  }
}

/** Closes the preview window and records the visit. Safe to call when nothing is open. */
export async function endPreview(): Promise<PreviewOutcome> {
  const current = session;
  if (!current) return finishing ?? lastOutcome ?? { kind: "nothing_seen" };
  await invoke("preview_close", { input: { sessionId: current.sessionId } }).catch(() => undefined);
  return finish(current.sessionId);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Resolves true when the current page finishes loading, false after `ms` or when the window closes. */
function waitForLoad(sessionId: string, loadedBefore: number, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const seen = () => session?.sessionId === sessionId && session.loaded && session.pages.length > loadedBefore;
    const done = (value: boolean) => { loadWaiters.delete(check); clearTimeout(timer); resolve(value); };
    const check = () => { if (!session || session.sessionId !== sessionId) done(false); else if (seen()) done(true); };
    const timer = setTimeout(() => done(seen()), ms);
    loadWaiters.add(check);
    check();
  });
}

/**
 * The Agent's preview step: opens a registered address in the preview window while the person watches,
 * waits for the page, asks the address directly what it answers, records the visit, and closes the window.
 */
export async function runAgentPreviewStep(step: Extract<AppControlStep, { action: "preview" }>, runId: string, shouldStop: () => boolean): Promise<{ ok: true; detail: string } | { ok: false; reason: string }> {
  const preview = await desktopClient.getPreview().catch(() => ({ ok: false as const, error: "preview_unavailable" }));
  if (!preview.ok) return { ok: false, reason: "the registered preview addresses could not be read" };
  if (!preview.data.enabled) return { ok: false, reason: "the preview window is switched off for this workspace" };
  const target = preview.data.targets.find((candidate) => candidate.host === step.host);
  if (!target) return { ok: false, reason: `${step.host} is not a registered preview address` };
  const opened = await openPreview({ target, allowedHosts: preview.data.targets.map((t) => t.host), path: step.path, actor: "agent", agentRunId: runId, keepPictures: preview.data.screenshots === true });
  if (!opened.ok) return { ok: false, reason: opened.reason };
  const loaded = await waitForLoad(opened.sessionId, 0, 20_000);
  let probe: PreviewProbe | null = null;
  if (session?.sessionId === opened.sessionId) {
    probe = await invoke<PreviewProbe>("preview_probe", { input: { sessionId: opened.sessionId, url: `https://${step.host}${step.path}`, ...(step.expect ? { expect: step.expect } : {}) } }).catch(() => null);
    if (session?.sessionId === opened.sessionId) session = { ...session, probe };
  }
  // Leave the page up briefly so the person watching can see what the Agent saw; the picture is taken once it has settled.
  if (loaded && session?.sessionId === opened.sessionId && session.keepPictures) {
    await sleep(PICTURE_SETTLE_MS);
    await settlePictures(opened.sessionId);
  }
  for (let waited = 0; waited < 2_000 && !shouldStop() && session?.sessionId === opened.sessionId; waited += 250) await sleep(250);
  const outcome = await endPreview();
  const where = `${step.host}${step.path === "/" ? "" : step.path}`;
  if (!loaded) return { ok: false, reason: `${where} did not finish loading in the preview window${probe ? ` (it answered ${probe.status})` : ""}` };
  const answered = probe ? `answered ${probe.status} in ${probe.ms} ms` : "gave no answer to a direct request";
  const text = step.expect ? (probe?.textFound ? `, contains “${step.expect}”` : `, does NOT contain “${step.expect}”`) : "";
  const build = target.liveCommitSha ? `, serving ${target.liveCommitSha.slice(0, 7)}` : ", build not known to V19";
  const kept = outcome.kind === "recorded" ? outcome.visit.screenshots.length : 0;
  const evidence = outcome.kind === "recorded" ? ` Visit recorded${kept ? ` with ${picturesWords(kept)}` : ""}.` : " The visit could not be recorded.";
  const detail = `Preview ${where}: loaded, ${answered}${text}${build}.${evidence}`;
  if (probe && (probe.status >= 400 || probe.status === 0)) return { ok: false, reason: detail };
  if (step.expect && !probe?.textFound) return { ok: false, reason: detail };
  return { ok: true, detail };
}
