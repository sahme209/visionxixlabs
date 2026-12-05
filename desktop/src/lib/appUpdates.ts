/**
 * In-app updates: one shared state for the app-wide notice and Settings.
 *
 * The native side (src-tauri/src/updates.rs) asks the V19 update feed what this install should run,
 * verifies the signed package and installs it. Releases reach installs in stages (10%, 50%, then
 * everyone over three days); a withdrawn release moves installs back automatically, and a person can
 * go back one version from Settings. Nothing installs without a click.
 */
import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface UpdateSupport { supported: boolean; reason: "direct" | "microsoft_store" | "package_manager" | "development_build"; installedVersion: string }
export interface UpdateOffer { version: string; kind: "update" | "rollback"; reason: string; releasePage: string | null; publishedAt: string | null }

export type UpdatePhase =
  | { kind: "idle" }
  | { kind: "checking"; intent: "update" | "rollback" }
  | { kind: "none"; intent: "update" | "rollback"; checkedAt: number }
  | { kind: "offer"; offer: UpdateOffer; intent: "update" | "rollback" }
  | { kind: "installing"; offer: UpdateOffer; downloaded: number; total: number | null }
  | { kind: "error"; message: string };

/** `announce` is on after a person picks "Check for Updates…" from the app menu, so the app-wide notice also reports "checking", "up to date" and errors. */
export interface UpdateState { support: UpdateSupport | null | undefined; phase: UpdatePhase; dismissed: string | null; announce: boolean; checkRequest: number; handledRequest: number }

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 30_000;
/** A check a person starts stays on "Checking…" at least this long, so a fast answer still reads as a fresh result. */
const MIN_VISIBLE_CHECK_MS = 600;

const INITIAL: UpdateState = { support: undefined, phase: { kind: "idle" }, dismissed: null, announce: false, checkRequest: 0, handledRequest: 0 };
let state: UpdateState = INITIAL;
let reportInFlight = false;
const listeners = new Set<() => void>();
function set(next: Partial<UpdateState>) { state = { ...state, ...next }; listeners.forEach((l) => l()); }

export function updateMessage(code: string): string {
  switch (code) {
    case "updates_not_supported": return "This copy of V19 is updated another way.";
    case "update_check_failed": return "V19 couldn't reach the update service. Check your connection and try again.";
    case "update_install_failed": return "The update couldn't be downloaded or didn't pass its signature check, so nothing was changed. Try again later.";
    case "update_not_checked": return "Check for updates again, then install.";
    default: return "Something went wrong with the update. Nothing was changed.";
  }
}

export async function loadUpdateSupport(): Promise<UpdateSupport | null> {
  if (state.support !== undefined) return state.support;
  try {
    const s = await invoke<UpdateSupport>("update_support");
    set({ support: s && typeof s.supported === "boolean" ? s : null });
  } catch { set({ support: null }); }
  return state.support ?? null;
}

export async function checkForUpdate(intent: "update" | "rollback", quiet = false): Promise<UpdateOffer | null> {
  const support = await loadUpdateSupport();
  if (!support?.supported) return null;
  if (state.phase.kind === "checking" && !quiet) reportInFlight = true; // a person asked while a background check runs: that check reports its result
  if (state.phase.kind === "installing" || state.phase.kind === "checking") return null;
  reportInFlight = !quiet;
  const previous = state.phase;
  set({ phase: { kind: "checking", intent } });
  const started = Date.now();
  const settle = async () => { if (!quiet) { const wait = MIN_VISIBLE_CHECK_MS - (Date.now() - started); if (wait > 0) await new Promise(r => setTimeout(r, wait)); } };
  try {
    const offer = await invoke<UpdateOffer | null>("update_check", { intent });
    await settle();
    set({ phase: offer ? { kind: "offer", offer, intent } : { kind: "none", intent, checkedAt: Date.now() } });
    return offer ?? null;
  } catch (e) {
    await settle();
    // A failed background check keeps whatever was shown before; only a person's check reports it.
    set({ phase: reportInFlight ? { kind: "error", message: updateMessage(String(e)) } : previous });
    return null;
  }
}

export async function installUpdate(): Promise<void> {
  if (state.phase.kind !== "offer") return;
  const offer = state.phase.offer;
  set({ phase: { kind: "installing", offer, downloaded: 0, total: null } });
  const stop = await listen<{ downloaded: number; total: number | null }>("v19-update-progress", (event) => {
    if (state.phase.kind === "installing") set({ phase: { kind: "installing", offer, downloaded: event.payload.downloaded, total: event.payload.total ?? null } });
  }).catch(() => () => {});
  try {
    await invoke("update_install"); // restarts V19 when it succeeds
  } catch (e) {
    set({ phase: { kind: "error", message: updateMessage(String(e)) } });
  } finally { stop(); }
}

export function dismissOffer() {
  if (state.phase.kind === "offer") set({ dismissed: `${state.phase.offer.kind}:${state.phase.offer.version}`, announce: false });
}

/** App menu → Check for Updates…: the app-wide notice runs the check (when this install may) and reports the result. */
export function requestUpdateCheck() {
  set({ announce: true, dismissed: null, checkRequest: state.checkRequest + 1 });
}

/** The notice that runs a menu-started check marks it taken, so a notice mounted later (for example after sign-in) does not run it again. */
export function takeUpdateCheckRequest(): boolean {
  if (state.checkRequest <= state.handledRequest) return false;
  set({ handledRequest: state.checkRequest });
  return true;
}

/** "Checked at 1:08 PM", in the person's own clock format. */
export function checkedAtText(at: number): string {
  return `Checked at ${new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`;
}

export function upToDateText(version: string, at: number): string {
  return `You're up to date (version ${version}). ${checkedAtText(at)}`;
}

export function closeUpdateAnnouncement() {
  set({ announce: false });
}

let timer: ReturnType<typeof setInterval> | null = null;
/** Background checks: shortly after start, then every six hours. Off when the organization manages updates. */
export function startBackgroundUpdateChecks(enabled: boolean): () => void {
  if (!enabled || timer) return () => {};
  const first = setTimeout(() => void checkForUpdate("update", true), FIRST_CHECK_MS);
  timer = setInterval(() => void checkForUpdate("update", true), CHECK_EVERY_MS);
  return () => { clearTimeout(first); if (timer) clearInterval(timer); timer = null; };
}

export function useAppUpdates(): UpdateState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
}

/** For tests only. */
export function resetAppUpdatesForTests() {
  state = INITIAL;
  reportInFlight = false;
  if (timer) clearInterval(timer);
  timer = null;
}
