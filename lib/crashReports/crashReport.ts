/**
 * Desktop crash reports: one closed payload shape, scrubbed on the device and
 * scrubbed again by the server (defense in depth). Pure: no I/O.
 *
 * A report carries only what is needed to find and fix a bug in V19 itself:
 * the error kind, a scrubbed message, scrubbed stack frames, the app version,
 * the operating system family and which screen was open. It never carries an
 * account, workspace, email, repository, URL, file path, request body or
 * credential. Reports are only sent when the person turned them on.
 */

import { redact } from "../security/redaction";

export const CRASH_REPORT_KINDS = ["window_error", "unhandled_rejection", "view_render", "native_panic"] as const;
export type CrashReportKind = (typeof CRASH_REPORT_KINDS)[number];

export const CRASH_REPORT_PLATFORMS = ["macos", "windows", "linux", "other"] as const;
export type CrashReportPlatform = (typeof CRASH_REPORT_PLATFORMS)[number];

export const MAX_CRASH_MESSAGE_CHARS = 400;
export const MAX_CRASH_STACK_FRAMES = 25;
export const MAX_CRASH_FRAME_CHARS = 200;
export const MAX_CRASH_REPORT_BYTES = 16 * 1024;

export interface CrashReportPayload {
  kind: CrashReportKind;
  message: string;
  stack: string[];
  appVersion: string;
  platform: CrashReportPlatform;
  arch: string;
  /** Screen that was open, from a fixed list of screen names. Never a URL. */
  view: string;
  /** ISO time the crash happened, rounded to the minute. */
  occurredAt: string;
}

const VERSION_RE = /^\d{1,3}\.\d{1,3}\.\d{1,4}(?:-[0-9A-Za-z.]{1,24})?$/;
const ARCH_RE = /^[a-z0-9_]{1,16}$/;
const VIEW_RE = /^[a-z][a-z0-9_-]{0,39}$/;

/** Extra rules on top of the shared credential redaction: personal and location data. */
const PRIVACY_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  // V19 API keys and session tokens.
  [/\b(?:v19|vxl|axm)_[A-Za-z0-9_-]{12,}\b/gi, "[key]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [token]"],
  // Email addresses.
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  // The app's own bundle (tauri://localhost/assets/index-abc.js:12:3): keep the bundle file name and line.
  [/\b(?:tauri|asset|ipc):\/\/[^\s'"`)<>\]]*\/([A-Za-z0-9._-]+\.(?:js|mjs|css|html))(?=[:\s)]|$)/gi, "app/$1"],
  // Any other URL: drop it entirely so a host, path or query never leaves the device.
  [/\b(?:https?|wss?|file|tauri|asset|ipc):\/\/[^\s'"`)<>\]]*/gi, "[url]"],
  // Home folders and absolute paths (macOS, Linux, Windows, UNC). Keep the file name only.
  [/(?:[A-Za-z]:\\|\\\\)[^\s'"`:)]*\\([^\\\s'"`:)]+)/g, "…\\$1"],
  [/(?:\/(?:Users|home|private|var|tmp|Volumes|mnt|opt|root|srv|etc|Applications|Library)\b)[^\s'"`:)]*\/([^/\s'"`:)]+)/g, "…/$1"],
  [/~\/[^\s'"`:)]*\/([^/\s'"`:)]+)/g, "…/$1"],
  // IP addresses.
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[ip]"],
  [/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, "[ip]"],
  // Long opaque values (hex ids, base64 blobs, UUIDs) that might identify a customer object.
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]"],
  [/\b[0-9a-f]{24,}\b/gi, "[id]"],
  [/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, "[redacted]"],
  // Quoted values often hold names, branch names or customer text.
  [/"[^"\n]{25,}"/g, '"[text]"'],
  [/'[^'\n]{25,}'/g, "'[text]'"],
];

/** Scrubs one line of crash text. Idempotent, so the server can safely run it again. */
export function scrubCrashText(value: string, maxChars = MAX_CRASH_MESSAGE_CHARS): string {
  let text = String(value ?? "").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, " ");
  text = redact(text);
  for (const [pattern, replacement] of PRIVACY_RULES) text = text.replace(pattern, replacement);
  text = text.replace(/\s+/g, " ").trim();
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

/** Splits and scrubs a stack trace into at most 25 short frames. */
export function scrubStack(stack: unknown): string[] {
  if (typeof stack !== "string" && !Array.isArray(stack)) return [];
  const lines = Array.isArray(stack) ? stack.map(String) : stack.split("\n");
  return lines
    .map(line => scrubCrashText(line, MAX_CRASH_FRAME_CHARS))
    .filter(line => line.length > 0)
    .slice(0, MAX_CRASH_STACK_FRAMES);
}

export function normalizePlatform(value: unknown): CrashReportPlatform {
  const v = String(value ?? "").toLowerCase();
  if (v === "macos" || v === "darwin" || v.includes("mac")) return "macos";
  if (v.startsWith("win")) return "windows";
  if (v === "linux" || v.includes("linux")) return "linux";
  return "other";
}

function roundToMinute(value: unknown, now: Date): string {
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  const ms = Number.isFinite(parsed) ? parsed : now.getTime();
  const clamped = Math.min(ms, now.getTime());
  return new Date(Math.floor(clamped / 60_000) * 60_000).toISOString();
}

export type CrashReportValidation =
  | { ok: true; report: CrashReportPayload }
  | { ok: false; reason: "not_an_object" | "unknown_kind" | "bad_version" | "too_large" };

/**
 * Turns untrusted input into a scrubbed, closed report. The device and the
 * server both call this; unknown fields are dropped, never stored.
 */
export function validateCrashReport(input: unknown, now = new Date()): CrashReportValidation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, reason: "not_an_object" };
  const raw = input as Record<string, unknown>;
  if (!CRASH_REPORT_KINDS.includes(raw.kind as CrashReportKind)) return { ok: false, reason: "unknown_kind" };
  const appVersion = String(raw.appVersion ?? "");
  if (!VERSION_RE.test(appVersion)) return { ok: false, reason: "bad_version" };
  const arch = String(raw.arch ?? "").toLowerCase();
  const view = String(raw.view ?? "").toLowerCase();
  const report: CrashReportPayload = {
    kind: raw.kind as CrashReportKind,
    message: scrubCrashText(String(raw.message ?? "")) || "(no message)",
    stack: scrubStack(raw.stack),
    appVersion,
    platform: normalizePlatform(raw.platform),
    arch: ARCH_RE.test(arch) ? arch : "unknown",
    view: VIEW_RE.test(view) ? view : "unknown",
    occurredAt: roundToMinute(raw.occurredAt, now),
  };
  if (JSON.stringify(report).length > MAX_CRASH_REPORT_BYTES) return { ok: false, reason: "too_large" };
  return { ok: true, report };
}

/**
 * Groups reports of the same bug. Built from the kind, the message with numbers
 * removed and the first three frames, so the same crash on two machines groups.
 */
export function crashFingerprint(report: Pick<CrashReportPayload, "kind" | "message" | "stack">): string {
  const basis = [report.kind, report.message.replace(/\d+/g, "#"), ...report.stack.slice(0, 3).map(f => f.replace(/:\d+(?::\d+)?/g, ""))].join("|");
  let hash = 0x811c9dc5;
  for (let i = 0; i < basis.length; i++) {
    hash ^= basis.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `crash_${hash.toString(16).padStart(8, "0")}`;
}
