# Desktop offline mode and opt-in crash reports

Last reviewed: 2026-12-03

## Offline mode

- **Signal.** `desktop/src/lib/offline/connectivity.ts` is the one app-wide state. Any HTTP answer from the service marks it online; a native "could not be reached / did not respond / failed before a verified response" error marks it unreachable; the OS `offline` event marks the device offline.
- **Reads.** `desktopFetch` saves successful JSON GET answers under `/api/desktop/*` (`offlineReadCache.ts`). When the service can't be reached, the same GET is answered from the saved copy with the `x-v19-offline-saved-at` header, and the banner shows that time. Copies expire after 72 hours, are capped (256 KB each, 4 MB, 120 entries), are keyed to a SHA-256 hash of the signed-in credential (never the credential) and are erased on sign-out. Session, keys, pairing, identity, credentials, secrets, auth, access, handoff, MCP, billing and crash-report paths are never saved (`offlinePolicy.ts`).
- **Changes.** Any non-GET request is refused before it leaves the device while the OS reports offline. A change that fails with "could not be reached" is reported as not sent. A timeout keeps the original wording, because it may have been delivered. Changes are never queued, so a deploy, merge, rollback or run never starts by itself on reconnect.
- **The one queued action.** Approval votes cast from the tray (`voteQueue.ts`) are still sent on reconnect, but only within 30 minutes of casting; older votes are dropped with a notification so a late approval cannot unblock a deploy nobody is watching.
- **Banner.** `components/OfflineBanner.tsx`: offline vs. service unreachable, saved-data time, "nothing is sent while offline, and nothing starts by itself when you reconnect", and the queued vote count.

## Crash reports (opt-in, self-hosted)

- **Off by default.** Setting `crash_reports_enabled` (Rust `config.rs`, Settings → Profile → Privacy). When off, nothing is sent; a native crash note from the last run is deleted unsent.
- **Collected.** Window `error`, `unhandledrejection`, a screen that fails to draw (`WorkspaceViewBoundary`), and Rust panics (`src-tauri/src/crash_report.rs` writes a local note with the message and `file.rs:line` only).
- **Scrubbed twice.** `lib/crashReports/crashReport.ts` (shared, pure) runs on the device and again on the server: shared credential redaction plus emails, URLs (only the app's own bundle file name is kept), file paths (file name only), IPs, UUIDs/long IDs, long opaque values and long quoted text. Closed shape: kind, message, ≤25 frames, app version, OS family, arch, screen name, time rounded to the minute.
- **Anonymous.** `desktopFetch` never attaches the bearer token to `/api/desktop/crash-reports`; the route never reads one.
- **Storage.** `DesktopCrashReport` table (migration `20261205010000_desktop_crash_reports`), at most 20 copies per bug per hour, 90-day retention, 6 reports per IP per minute. No third-party vendor.
- **Founder view.** `/founder/crashes` groups by fingerprint (kind + message shape + top three frames).

## Keep in sync

Privacy page (desktop section), `/docs/desktop-install#offline`, the `desktop_app_pairing` demo scenario step 26, and the tests in `lib/crashReports/__tests__/` and `lib/desktop/__tests__/desktopOfflineMode.test.ts`.
