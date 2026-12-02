/**
 * POST /api/v1/changes/observed/gcp — Google Cloud Pub/Sub push endpoint for the no-code change watch
 * (`/gcp/v19-change-watch.sh`). Auth is the push subscription's Google-signed OIDC token: audience
 * `v19-change-watch:<workspace id>`, service account `<name>@<project>.iam.gserviceaccount.com`. Only audit
 * entries from that service account's own project are accepted (see lib/changes/gcpPush.ts).
 *
 * 2xx tells Pub/Sub the message is handled (including entries that are not changes or come from another
 * project); 401/403 and 503 make it retry with backoff.
 */
import { NextResponse, type NextRequest } from "next/server";
import { noStore, readJson } from "@/lib/changes/apiAuth";
import { logEntryFromPush, verifyGcpPushToken } from "@/lib/changes/gcpPush";
import { normalizeEvent } from "@/lib/changes/observedChange";
import { ingestObservedChanges } from "@/lib/changes/observedChangeStore";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await verifyGcpPushToken({ authorization: req.headers.get("authorization") });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason }, { status: auth.reason === "missing_token" || auth.reason === "invalid_token" ? 401 : 403, headers: noStore });
  const body = await readJson(req, 2 * 1024 * 1024);
  if (body instanceof NextResponse) return body;
  const entry = logEntryFromPush(body.value);
  if (!entry) return NextResponse.json({ ok: false, error: "invalid_push_message" }, { status: 400, headers: noStore });
  const event = normalizeEvent("gcp_audit", entry);
  if (!event) return NextResponse.json({ ok: true, data: { received: 1, changes: 0 } }, { headers: noStore });
  if (event.scope !== `gcp-${auth.project}`) {
    // A project's service account may only report that project's changes. Dropped (not retried): a
    // folder or organization sink must use one subscription per project.
    return NextResponse.json({ ok: true, data: { received: 1, changes: 0, rejected: "project_mismatch" } }, { headers: noStore });
  }
  const result = await ingestObservedChanges({ organizationId: auth.organizationId, provider: "gcp_audit", records: [entry], now: new Date() });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: result.summary }, { headers: noStore });
}
