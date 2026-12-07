/**
 * V19 Hosting: any release opens on its own address (pure). A copy of that exact release runs on the app's preview
 * server at an address that never changes for that release ("<app>-r-<id>"), so a link shared today opens the same
 * release next week. Like a pull-request preview it runs with the first environment's plain variables, never
 * secrets or databases, and sits behind the preview password when one is set. A copy stops after
 * RELEASE_ADDRESS_HOURS and the newest RELEASE_ADDRESSES_KEPT stay running per app; opening it again brings it back
 * at the same address. No I/O here.
 */

/** How long a copy keeps running after it was opened. */
export const RELEASE_ADDRESS_HOURS = 24;
/** Copies kept running per app; opening another stops the oldest. */
export const RELEASE_ADDRESSES_KEPT = 3;

const SHA_RE = /^[0-9a-f]{40}$/;
const DIGEST_IMAGE_RE = /^[a-z0-9][a-z0-9._\/:-]{0,250}@sha256:[0-9a-f]{64}$/;
const LOCAL_IMAGE_RE = /^sha256:[0-9a-f]{64}$/;

/** Slot of a release's own address: "<app>-r-<7 characters of the release id>", within the 48-character slot limit. */
export function releaseAddressSlot(appSlug: string, releaseId: string): string {
  const tag = releaseId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(-7).padStart(7, "0");
  return `${appSlug.slice(0, 38).replace(/-+$/, "")}-r-${tag}`;
}

export type ReleaseAddressError = "release_not_found" | "release_never_ran" | "no_preview_server" | "release_cannot_be_copied";

export interface ReleaseForAddress { kind: string; status: string; serverId: string; image: string; builtImageId: string | null; buildMode: string; dockerfilePath: string | null; commitSha: string }

export type ReleaseAddressPlan = { ok: true; buildMode: "image"; image: string } | { ok: true; buildMode: "dockerfile"; dockerfilePath: string | null } | { ok: false; error: ReleaseAddressError };

/**
 * How to run a copy of a release on the preview server, reusing the exact bytes whenever possible:
 * the image the server already built (same server), else the digest-pinned registry image, else a build of the
 * same commit with the same Dockerfile (apps V19 builds on its servers). Only a release that went live can be copied.
 */
export function releaseAddressPlan(release: ReleaseForAddress | null, app: { buildsOnServer: boolean; previewServerId: string | null }): ReleaseAddressPlan {
  if (!release || release.kind !== "release") return { ok: false, error: "release_not_found" };
  if (release.status !== "healthy") return { ok: false, error: "release_never_ran" };
  if (!app.previewServerId) return { ok: false, error: "no_preview_server" };
  if (release.builtImageId && LOCAL_IMAGE_RE.test(release.builtImageId) && release.serverId === app.previewServerId) return { ok: true, buildMode: "image", image: release.builtImageId };
  if (release.buildMode === "image" && DIGEST_IMAGE_RE.test(release.image)) return { ok: true, buildMode: "image", image: release.image };
  if (release.buildMode === "dockerfile" && app.buildsOnServer && SHA_RE.test(release.commitSha)) return { ok: true, buildMode: "dockerfile", dockerfilePath: release.dockerfilePath };
  return { ok: false, error: "release_cannot_be_copied" };
}

/** When a copy opened at `openedAt` stops. */
export function releaseAddressEndsAt(openedAt: Date): Date {
  return new Date(openedAt.getTime() + RELEASE_ADDRESS_HOURS * 3_600_000);
}

/** Whether a copy still running past its time should be stopped now. */
export function releaseAddressExpired(openedAt: Date, now: Date): boolean {
  return now.getTime() >= releaseAddressEndsAt(openedAt).getTime();
}

/** Which running copies to stop so only the newest `keep` stay. Input newest first. */
export function releaseAddressesToRetire<T extends { id: string; removedAt: Date | null }>(newestFirst: readonly T[], keep = RELEASE_ADDRESSES_KEPT): T[] {
  return newestFirst.filter((r) => !r.removedAt).slice(keep);
}

export type ReleaseAddressState = "starting" | "live" | "failed" | "stopped";

/** What a release's own address is doing, in one word the page can show. */
export function releaseAddressState(row: { status: string; removedAt: Date | null } | null): ReleaseAddressState | null {
  if (!row) return null;
  if (row.removedAt || row.status === "removed" || row.status === "superseded") return "stopped";
  if (row.status === "healthy") return "live";
  if (row.status === "failed") return "failed";
  return "starting";
}

/** "Stops in 23 h", "Stops in 40 min", "Stops in under a minute": how long the copy keeps running. */
export function releaseAddressCountdown(openedAt: Date, now: Date): string {
  const ms = releaseAddressEndsAt(openedAt).getTime() - now.getTime();
  if (ms <= 60_000) return "Stops in under a minute";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 90) return `Stops in ${minutes} min`;
  return `Stops in ${Math.floor(minutes / 60)} h`;
}
