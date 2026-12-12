/**
 * POST /api/v1/kubernetes/agent/report — the V19 Kubernetes agent sends what runs in its cluster.
 *
 * Sent every 30 seconds from inside the cluster (outbound HTTPS only; V19 never connects to the cluster).
 * Body: {cluster, environment?, agentVersion, namespaces[], objects[{apiVersion, kind, namespace, name, generation,
 * labels, spec, status, revision?, warnings[]}], truncated?, unreadable?[]}. Secrets are refused; plain env values
 * and ConfigMap values are sealed to SHA-256 fingerprints before they are stored.
 * Authorization: Bearer <V19 key with change:observe>, mounted from a Kubernetes Secret.
 * Answers {ok, clusterId, objects, intervalSeconds}.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { parseAgentReport } from "@/lib/kubeLive/kubeLiveKernel";
import { saveAgentReport } from "@/lib/kubeLive/kubeLiveStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 8 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const auth = await changeApiAuth(req, "change:observe", "POST /api/v1/kubernetes/agent/report");
  if (auth instanceof NextResponse) return auth;
  const body = await readJson(req, MAX_BYTES);
  if (body instanceof NextResponse) return body;
  const parsed = parseAgentReport(body.value);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400, headers: noStore });
  try {
    const saved = await saveAgentReport({ organizationId: auth.organizationId, apiKeyId: auth.apiKeyId }, parsed.value);
    return NextResponse.json({ ok: true, ...saved }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "report_not_saved" }, { status: 503, headers: noStore });
  }
}
