/**
 * GET /api/desktop/updates/:target/:arch/:bundle/:version
 *
 * The desktop app's in-app update feed (Tauri updater format). Public, like the download page:
 * the answer only names a published, signed release. Headers from the app:
 *   X-V19-Install-Id      stable random id of this install, used for the staged rollout bucket
 *   X-V19-Update-Intent   "update" (default) or "rollback" (the person chose "Go back")
 *
 * 200 → { version, notes, pub_date, url, signature, v19: { kind, reason, rolloutPercent, releasePage } }
 * 204 → nothing to install. 400 → malformed request. 503 → release information unreadable.
 */
import { NextResponse, type NextRequest } from "next/server";
import { decideDesktopUpdate, isPlainVersion, isUpdateBundle, isUpdateTarget, type UpdateIntent } from "@/lib/desktop/updateRollout";
import { readFeedReleases, readRolloutFile, readUpdateSignature } from "@/lib/desktop/updateFeed";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest, context: { params: Promise<{ target: string; arch: string; bundle: string; version: string }> }) {
  const { target, arch, bundle, version } = await context.params;
  const installed = version.replace(/^v/, "");
  if (!isUpdateTarget(target) || !isUpdateBundle(bundle) || !isPlainVersion(installed) || !/^[a-z0-9_]{1,16}$/.test(arch)) {
    return NextResponse.json({ error: "unsupported_update_request" }, { status: 400, headers: NO_STORE });
  }
  const intentHeader = request.headers.get("x-v19-update-intent");
  const intent: UpdateIntent = intentHeader === "rollback" ? "rollback" : "update";
  const installId = request.headers.get("x-v19-install-id");

  let releases, rollout;
  try {
    [releases, rollout] = await Promise.all([readFeedReleases(), readRolloutFile()]);
  } catch {
    return NextResponse.json({ error: "update_feed_unavailable" }, { status: 503, headers: { ...NO_STORE, "Retry-After": "300" } });
  }

  const decision = decideDesktopUpdate({ installed, target, arch, bundle, installId, intent, releases, overrides: rollout.releases, now: new Date() });
  if (decision.kind === "none") return new NextResponse(null, { status: 204, headers: { ...NO_STORE, "X-V19-Update-Reason": decision.reason } });

  let signature: string;
  try {
    signature = await readUpdateSignature(decision.signature.url);
  } catch {
    return NextResponse.json({ error: "update_signature_unavailable" }, { status: 503, headers: { ...NO_STORE, "Retry-After": "300" } });
  }

  return NextResponse.json({
    version: decision.release.version,
    notes: decision.kind === "rollback" ? `Go back to V19 ${decision.release.version}. ${decision.reason}.` : `V19 ${decision.release.version}`,
    pub_date: decision.release.publishedAt,
    url: decision.asset.url,
    signature,
    v19: { kind: decision.kind, reason: decision.reason, rolloutPercent: decision.rollout.percent, releasePage: decision.release.htmlUrl },
  }, { status: 200, headers: NO_STORE });
}
