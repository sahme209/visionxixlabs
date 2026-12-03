/**
 * Desktop in-app updates: staged rollout and rollback decisions (pure).
 *
 * The desktop app asks the update feed "I run version X on this platform, what should I install?".
 * This module answers from the published releases and the rollout overrides, with no I/O:
 *
 * - A new release reaches installs in stages, by its age: 10% at once, 50% after a day, everyone
 *   after three days. Each install has a stable random id; its bucket (0–99) for a version decides
 *   whether it is inside the current percentage, so an install never flips in and out.
 * - The rollout file can pause a release (nobody new gets it), pull it (nobody new gets it and
 *   installs already on it are moved back to the newest good release), set a fixed percentage, or
 *   release it to everyone at once.
 * - "Go back to the previous version" offers the newest good release older than the installed one.
 *
 * The app verifies every package against the update signing key compiled into it, so the feed can
 * choose which signed release an install gets but can never make it run unsigned code.
 */

import { createHash } from "node:crypto";

export type UpdateTarget = "darwin" | "windows" | "linux";
export type UpdateBundle = "app" | "nsis" | "msi" | "appimage" | "deb" | "rpm";
export type UpdateIntent = "update" | "rollback";
export type RolloutStatus = "live" | "paused" | "pulled";

export interface FeedAsset { name: string; url: string }

export interface FeedRelease {
  /** Semver without the tag prefix, e.g. "0.1.35". */
  version: string;
  publishedAt: string;
  htmlUrl: string;
  assets: readonly FeedAsset[];
}

export interface RolloutOverride {
  status?: RolloutStatus;
  /** Fixed percentage that replaces the age-based schedule (0–100). */
  percent?: number;
  /** Short reason recorded with a pause or pull, shown in the founder console. */
  reason?: string;
}

export interface RolloutFile {
  schema: "v19.desktop-update-rollout/1";
  releases: Record<string, RolloutOverride>;
}

export interface RolloutStep { afterHours: number; percent: number }

/** Age-based stages for every release that has no fixed percentage. */
export const DEFAULT_ROLLOUT_SCHEDULE: readonly RolloutStep[] = [
  { afterHours: 0, percent: 10 },
  { afterHours: 24, percent: 50 },
  { afterHours: 72, percent: 100 },
];

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const INSTALL_ID_RE = /^[A-Za-z0-9-]{16,64}$/;

export function isUpdateTarget(value: string): value is UpdateTarget {
  return value === "darwin" || value === "windows" || value === "linux";
}

export function isUpdateBundle(value: string): value is UpdateBundle {
  return ["app", "nsis", "msi", "appimage", "deb", "rpm"].includes(value);
}

export function isPlainVersion(value: string): boolean {
  return VERSION_RE.test(value);
}

export function isInstallId(value: string): boolean {
  return INSTALL_ID_RE.test(value);
}

/** Numeric comparison of plain x.y.z versions. Non-matching strings sort lowest. */
export function compareVersions(a: string, b: string): number {
  const pa = a.match(VERSION_RE), pb = b.match(VERSION_RE);
  if (!pa || !pb) return pa ? 1 : pb ? -1 : 0;
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d;
  }
  return 0;
}

/** Stable 0–99 bucket for an install and a version; a new version reshuffles who goes first. */
export function rolloutBucket(installId: string, version: string): number {
  const hex = createHash("sha256").update(`${installId}:${version}`).digest("hex").slice(0, 8);
  return parseInt(hex, 16) % 100;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export interface RolloutState {
  status: RolloutStatus;
  /** Share of installs that are offered this release right now. Zero when paused or pulled. */
  percent: number;
  /** "schedule" while the age-based stages apply, "fixed" when the rollout file sets a percentage. */
  mode: "schedule" | "fixed";
  /** When the schedule reaches the next stage, if it has one. */
  nextStepAt: string | null;
  nextStepPercent: number | null;
  reason: string | null;
}

export function rolloutState(release: Pick<FeedRelease, "version" | "publishedAt">, overrides: RolloutFile["releases"], now: Date, schedule: readonly RolloutStep[] = DEFAULT_ROLLOUT_SCHEDULE): RolloutState {
  const o = overrides[release.version] ?? {};
  const status: RolloutStatus = o.status === "paused" || o.status === "pulled" ? o.status : "live";
  const reason = typeof o.reason === "string" && o.reason.trim() ? o.reason.trim().slice(0, 200) : null;
  if (typeof o.percent === "number") {
    const p = clampPercent(o.percent);
    return { status, percent: status === "live" ? p : 0, mode: "fixed", nextStepAt: null, nextStepPercent: null, reason };
  }
  const published = Date.parse(release.publishedAt);
  const ageHours = Number.isFinite(published) ? (now.getTime() - published) / 3_600_000 : 0;
  const steps = [...schedule].sort((a, b) => a.afterHours - b.afterHours);
  let percent = 0;
  let next: RolloutStep | null = null;
  for (const step of steps) {
    if (ageHours >= step.afterHours) percent = clampPercent(step.percent);
    else { next = step; break; }
  }
  return {
    status,
    percent: status === "live" ? percent : 0,
    mode: "schedule",
    nextStepAt: next && Number.isFinite(published) ? new Date(published + next.afterHours * 3_600_000).toISOString() : null,
    nextStepPercent: next ? clampPercent(next.percent) : null,
    reason,
  };
}

/**
 * The update package for one platform and the detached update signature beside it.
 * Names follow the release pipeline: V19_<version>_<arch>.app.tar.gz on macOS, the installer
 * itself elsewhere, and "<package>.sig" for the signature.
 */
export function pickUpdateAsset(release: FeedRelease, target: UpdateTarget, arch: string, bundle: UpdateBundle): { asset: FeedAsset; signature: FeedAsset } | null {
  const ext: Record<UpdateBundle, RegExp> = {
    app: /\.app\.tar\.gz$/i, nsis: /-setup\.exe$/i, msi: /\.msi$/i, appimage: /\.appimage$/i, deb: /\.deb$/i, rpm: /\.rpm$/i,
  };
  const bundleTarget: Record<UpdateBundle, UpdateTarget> = { app: "darwin", nsis: "windows", msi: "windows", appimage: "linux", deb: "linux", rpm: "linux" };
  if (bundleTarget[bundle] !== target) return null;
  const archOk = (name: string): boolean => {
    const n = name.toLowerCase();
    if (target === "darwin") return arch === "aarch64" ? /aarch64|arm64/.test(n) : arch === "x86_64" ? /x64|x86_64|intel/.test(n) && !/aarch64|arm64/.test(n) : false;
    return arch === "x86_64";
  };
  const byName = new Map(release.assets.map((a) => [a.name, a]));
  const candidates = release.assets.filter((a) => ext[bundle].test(a.name) && archOk(a.name) && a.name.includes(release.version));
  for (const asset of candidates) {
    const signature = byName.get(`${asset.name}.sig`);
    if (signature) return { asset, signature };
  }
  return null;
}

export interface UpdateDecisionInput {
  installed: string;
  target: UpdateTarget;
  arch: string;
  bundle: UpdateBundle;
  /** Stable random install id from the app; without one only fully released versions are offered. */
  installId: string | null;
  intent: UpdateIntent;
  releases: readonly FeedRelease[];
  overrides: RolloutFile["releases"];
  now: Date;
}

export type UpdateDecision =
  | { kind: "none"; reason: string }
  | { kind: "update" | "rollback"; release: FeedRelease; asset: FeedAsset; signature: FeedAsset; reason: string; rollout: RolloutState };

export function decideDesktopUpdate(input: UpdateDecisionInput): UpdateDecision {
  if (!isPlainVersion(input.installed)) return { kind: "none", reason: "installed version is not a release version" };
  const withAssets = input.releases
    .filter((r) => isPlainVersion(r.version))
    .map((r) => ({ release: r, files: pickUpdateAsset(r, input.target, input.arch, input.bundle), state: rolloutState(r, input.overrides, input.now) }))
    .filter((r): r is typeof r & { files: NonNullable<typeof r.files> } => r.files !== null)
    .sort((a, b) => compareVersions(b.release.version, a.release.version));

  const installedState = rolloutState({ version: input.installed, publishedAt: "" }, input.overrides, input.now);
  const older = withAssets.filter((r) => compareVersions(r.release.version, input.installed) < 0);

  if (installedState.status === "pulled" || input.intent === "rollback") {
    const pulled = installedState.status === "pulled";
    // Go back to the newest older release that is neither pulled nor paused. A pulled version moves
    // installs only to a release everyone already has, never to one still being staged.
    const target = older.find((r) => r.state.status === "live" && (!pulled || r.state.percent >= 100));
    if (!target) return { kind: "none", reason: pulled ? "installed version was withdrawn but no earlier release is available for this platform" : "no earlier release is available for this platform" };
    return {
      kind: "rollback", release: target.release, asset: target.files.asset, signature: target.files.signature, rollout: target.state,
      reason: pulled ? `${input.installed} was withdrawn${installedState.reason ? `: ${installedState.reason}` : ""}` : `going back to ${target.release.version} as requested`,
    };
  }

  const newer = withAssets.filter((r) => compareVersions(r.release.version, input.installed) > 0 && r.state.status === "live");
  for (const r of newer) {
    if (r.state.percent >= 100) return { kind: "update", release: r.release, asset: r.files.asset, signature: r.files.signature, rollout: r.state, reason: `${r.release.version} is available to everyone` };
    if (input.installId && isInstallId(input.installId) && r.state.percent > 0 && rolloutBucket(input.installId, r.release.version) < r.state.percent) {
      return { kind: "update", release: r.release, asset: r.files.asset, signature: r.files.signature, rollout: r.state, reason: `${r.release.version} is rolling out to ${r.state.percent}% of installs and this install is included` };
    }
  }
  return { kind: "none", reason: newer.length ? "a newer release is still rolling out and has not reached this install yet" : "this install is up to date" };
}

/** Validates the rollout file; anything unreadable is treated as "no overrides", never as a pull. */
export function parseRolloutFile(raw: unknown): RolloutFile {
  const empty: RolloutFile = { schema: "v19.desktop-update-rollout/1", releases: {} };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const r = raw as { schema?: unknown; releases?: unknown };
  if (r.schema !== "v19.desktop-update-rollout/1" || !r.releases || typeof r.releases !== "object" || Array.isArray(r.releases)) return empty;
  const releases: RolloutFile["releases"] = {};
  for (const [version, value] of Object.entries(r.releases as Record<string, unknown>)) {
    if (!isPlainVersion(version) || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const v = value as Record<string, unknown>;
    const o: RolloutOverride = {};
    if (v.status === "live" || v.status === "paused" || v.status === "pulled") o.status = v.status;
    if (typeof v.percent === "number" && Number.isFinite(v.percent)) o.percent = clampPercent(v.percent);
    if (typeof v.reason === "string") o.reason = v.reason.slice(0, 200);
    releases[version] = o;
  }
  return { schema: empty.schema, releases };
}
