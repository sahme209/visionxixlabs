/**
 * Opt-in crash reporter for the V19 desktop app.
 *
 * Off until the person turns on "Send crash reports" in Settings. When off,
 * nothing is collected or sent. When on, an uncaught error, a screen that fails
 * to draw, or a native crash from the previous run is scrubbed on this device
 * (credentials, emails, URLs, file paths, IDs and quoted text removed), then
 * sent once to V19's own service with no sign-in token attached. No third-party
 * crash service is involved.
 */

import { invoke } from "@tauri-apps/api/core";
import { crashFingerprint, validateCrashReport, type CrashReportKind, type CrashReportPayload } from "../../../lib/crashReports/crashReport";

const ENDPOINT = "/api/desktop/crash-reports";
/** At most this many reports leave the device per app session, one per distinct bug. */
export const MAX_REPORTS_PER_SESSION = 5;

let enabled = false;
let installed = false;
let currentView = "home";
let systemInfo: { platform: string; arch: string; version: string } | null = null;
const sentFingerprints = new Set<string>();

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Applied from preferences on launch and whenever the setting changes. */
export function setCrashReportsEnabled(value: boolean): void {
  enabled = value === true;
  // Always consume the previous run's native crash note: sent if allowed, otherwise just deleted.
  void sendPendingNativeCrash();
}

export function crashReportsEnabled(): boolean { return enabled; }

/** The screen name only (a fixed list in App), never a URL or record. */
export function setCrashReportView(view: string): void {
  currentView = view;
}

async function readSystemInfo() {
  if (systemInfo) return systemInfo;
  try {
    systemInfo = await invoke<{ platform: string; arch: string; version: string }>("get_system_info");
  } catch {
    systemInfo = null;
  }
  return systemInfo;
}

/** Builds the exact payload that would be sent. Exposed so Settings can show a preview. */
export function buildCrashReport(kind: CrashReportKind, error: unknown, info: { platform: string; arch: string; version: string }, view = currentView): CrashReportPayload | null {
  const err = error instanceof Error ? error : null;
  const message = err ? `${err.name}: ${err.message}` : typeof error === "string" ? error : "Non-error value thrown";
  const result = validateCrashReport({ kind, message, stack: err?.stack ?? "", appVersion: info.version, platform: info.platform, arch: info.arch, view, occurredAt: new Date().toISOString() });
  return result.ok ? result.report : null;
}

async function send(report: CrashReportPayload): Promise<boolean> {
  const fingerprint = crashFingerprint(report);
  if (sentFingerprints.has(fingerprint) || sentFingerprints.size >= MAX_REPORTS_PER_SESSION) return false;
  sentFingerprints.add(fingerprint);
  try {
    const response = await fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(report) });
    return response.ok;
  } catch {
    return false; // offline or unavailable: a crash report is never retried or stored
  }
}

/** Reports one error if the person opted in. Never throws. */
export async function reportCrash(kind: CrashReportKind, error: unknown): Promise<void> {
  if (!enabled || !isTauri()) return;
  try {
    const info = await readSystemInfo();
    if (!info) return;
    const report = buildCrashReport(kind, error, info);
    if (report) await send(report);
  } catch { /* the reporter must never cause a second failure */ }
}

/** A native crash from the previous run is noted locally by the app; send it if allowed, and always delete it. */
async function sendPendingNativeCrash(): Promise<void> {
  if (!isTauri()) return;
  try {
    const pending = await invoke<{ message: string; location: string; occurred_at_unix: number } | null>("take_pending_crash_report");
    if (!pending || !enabled) return;
    const info = await readSystemInfo();
    if (!info) return;
    const result = validateCrashReport({ kind: "native_panic", message: pending.message, stack: pending.location ? [pending.location] : [], appVersion: info.version, platform: info.platform, arch: info.arch, view: "native", occurredAt: pending.occurred_at_unix ? new Date(pending.occurred_at_unix * 1000).toISOString() : new Date().toISOString() });
    if (result.ok) await send(result.report);
  } catch { /* best-effort */ }
}

/** Installs the window listeners once. They do nothing unless reports are turned on. */
export function installCrashReporter(): void {
  if (installed || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  installed = true;
  window.addEventListener("error", event => { void reportCrash("window_error", event.error ?? event.message); });
  window.addEventListener("unhandledrejection", event => { void reportCrash("unhandled_rejection", event.reason); });
}

/** Test seam. */
export function resetCrashReporterForTests(): void {
  enabled = false;
  installed = false;
  currentView = "home";
  systemInfo = null;
  sentFingerprints.clear();
}
